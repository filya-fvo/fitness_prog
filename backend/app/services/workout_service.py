"""Workout instance business logic."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

from fastapi import HTTPException, status
from pydantic import ValidationError
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.orm.attributes import flag_modified

from app.models.exercise import Exercise
from app.models.program import Program
from app.models.user import User
from app.models.workout import Workout, WorkoutSet
from app.schemas.short_workout import ShortWorkoutSelection
from app.schemas.workout import (
    WorkoutCompleteRequest,
    WorkoutCreate,
    WorkoutPlan,
    WorkoutSetCreate,
    WorkoutUpdateRequest,
)
from app.services import cycle_training, illness_pause, planned_workout, program_publication, workout_customization, workout_execution
from app.services.short_workout import apply_short_workout, matches_short_workout
from app.services.workout_notifications import mark_occurrence_started
from app.services.workout_topology import require_active_plan_revision
from app.services.program_day_targets import apply_exercise_intent, execution_fields, with_readable_target_notes


async def _get_workout_for_user(
    session: AsyncSession,
    *,
    workout_id: uuid.UUID,
    user_id: uuid.UUID,
) -> Workout:
    result = await session.execute(
        select(Workout)
        .options(selectinload(Workout.sets))
        .where(
            Workout.id == workout_id,
            Workout.user_id == user_id,
            Workout.is_deleted.is_(False),
        )
    )
    workout = result.scalar_one_or_none()
    if workout is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Тренировка не найдена")
    return workout


def _normalize_plan(plan: WorkoutPlan | dict[str, Any] | None) -> dict[str, Any]:
    if plan is None:
        return {"title": None, "workout_type": None, "exercises": []}
    if isinstance(plan, WorkoutPlan):
        return plan.model_dump(mode="json")
    return WorkoutPlan.model_validate(plan).model_dump(mode="json")


def resolve_week_phase_meta(started_at: date | None, today: date | None = None) -> dict[str, Any]:
    """3-week cycle: light -> medium -> heavy."""
    today = today or date.today()
    if started_at is None:
        started_at = today
    weeks = max(0, (today - started_at).days // 7)
    week_in_cycle = (weeks % 3) + 1
    if week_in_cycle == 1:
        phase, label, rir, reps = "light", "Лёгкая", "4–5 повторов в запасе", "12-15"
    elif week_in_cycle == 2:
        phase, label, rir, reps = "medium", "Средняя", "3 повтора в запасе", "8-10"
    else:
        phase, label, rir, reps = "heavy", "Тяжёлая", "1–2 повтора в запасе", "5-8"
    return {
        "week_phase": phase,
        "week_in_cycle": week_in_cycle,
        "week_label": label,
        "week_rir": rir,
        "target_reps": reps,
        "cycle_index": weeks // 3,
    }



def phase_meta_from_name(
    phase: str,
    *,
    week_in_cycle: int | None = None,
    cycle_index: int = 0,
) -> dict[str, Any]:
    """Build phase meta from explicit light|medium|heavy."""
    key = (phase or "").strip().lower()
    table = {
        "light": (1, "Лёгкая", "4–5 повторов в запасе", "12-15"),
        "medium": (2, "Средняя", "3 повтора в запасе", "8-10"),
        "heavy": (3, "Тяжёлая", "1–2 повтора в запасе", "5-8"),
    }
    if key not in table:
        key = "medium"
    wic, label, rir, reps = table[key]
    return {
        "week_phase": key,
        "week_in_cycle": int(week_in_cycle or wic),
        "week_label": label,
        "week_rir": rir,
        "target_reps": reps,
        "cycle_index": max(0, int(cycle_index)),
    }


def next_phase_after_split_cycle(phase: str) -> str:
    order = ["light", "medium", "heavy"]
    key = (phase or "medium").strip().lower()
    if key not in order:
        key = "medium"
    return order[(order.index(key) + 1) % len(order)]


async def _load_exercises_map(
    session: AsyncSession,
    exercise_ids: list[uuid.UUID],
) -> dict[uuid.UUID, Exercise]:
    if not exercise_ids:
        return {}
    result = await session.scalars(
        select(Exercise).where(
            Exercise.id.in_(exercise_ids),
            Exercise.is_deleted.is_(False),
        )
    )
    items = list(result.all())
    found = {item.id: item for item in items}
    missing = [str(eid) for eid in exercise_ids if eid not in found]
    if missing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Не найдены упражнения: {', '.join(missing)}",
        )
    return found


def _extract_day_from_program(program: Program, day_index: int) -> dict[str, Any]:
    structure = program.structure or {}
    schedule = structure.get("schedule") or structure.get("days") or []
    if not isinstance(schedule, list) or not schedule:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="В программе нет тренировочных дней",
        )

    day: dict[str, Any] | None = None
    for item in schedule:
        if not isinstance(item, dict):
            continue
        idx = item.get("day_index", item.get("day"))
        if idx is None:
            continue
        try:
            if int(idx) == int(day_index):
                day = item
                break
        except (TypeError, ValueError):
            continue
    if day is None:
        if 1 <= day_index <= len(schedule) and isinstance(schedule[day_index - 1], dict):
            day = schedule[day_index - 1]
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"День программы №{day_index} не найден",
            )
    return day


async def build_plan_from_program_day(
    session: AsyncSession,
    program: Program,
    day_index: int,
    *,
    program_started_at: date | None = None,
    today: date | None = None,
    week_phase: str | None = None,
) -> dict[str, Any]:
    structure = program.structure or {}
    day = _extract_day_from_program(program, day_index)
    if week_phase:
        auto = resolve_week_phase_meta(program_started_at, today)
        phase = phase_meta_from_name(
            week_phase,
            week_in_cycle=None,
            cycle_index=int(auto.get("cycle_index") or 0),
        )
    else:
        phase = resolve_week_phase_meta(program_started_at, today)
    linear_progression = structure.get("progression") == "linear"
    if linear_progression:
        phase["week_label"] = "Линейный план"
        phase["week_rir"] = "Повторы по вашему плану"
    raw_exercises = day.get("exercises") or []
    if not raw_exercises:
        raw_ids = day.get("exercise_ids") or []
        raw_exercises = [{"exercise_id": eid} for eid in raw_ids]

    if not raw_exercises:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="В этом дне программы нет упражнений",
        )

    names: list[str] = []
    ids: list[uuid.UUID] = []
    for item in raw_exercises:
        if not isinstance(item, dict):
            continue
        if item.get("exercise_id"):
            ids.append(uuid.UUID(str(item["exercise_id"])))
        elif item.get("exercise_name"):
            names.append(str(item["exercise_name"]))

    by_id = await _load_exercises_map(session, ids) if ids else {}
    by_name: dict[str, Exercise] = {}
    if names:
        result = await session.scalars(
            select(Exercise).where(
                Exercise.name_ru.in_(names),
                Exercise.is_deleted.is_(False),
            )
        )
        for ex in result.all():
            by_name[ex.name_ru] = ex

    plan_exercises: list[dict[str, Any]] = []
    order = 1
    for item in raw_exercises:
        if not isinstance(item, dict):
            continue
        exercise: Exercise | None = None
        if item.get("exercise_id"):
            exercise = by_id.get(uuid.UUID(str(item["exercise_id"])))
        elif item.get("exercise_name"):
            exercise = by_name.get(str(item["exercise_name"]))
        if exercise is None:
            continue
        target_sets = int(item.get("sets") or item.get("target_sets") or 3)
        # Prefer phase-based reps (3-week cycle) over static seed reps
        target_reps = str(item.get("reps") or phase["target_reps"]) if linear_progression else phase["target_reps"]
        rest_value = item.get("rest_sec")
        if rest_value is None:
            rest_value = day.get("rest_sec_default")
        rest_sec = int(rest_value if rest_value is not None else 60)
        if not linear_progression and rest_sec != 0 and item.get("target") is None:
            if phase["week_phase"] == "heavy":
                rest_sec = max(rest_sec, 90)
            elif phase["week_phase"] == "light":
                rest_sec = min(rest_sec, 75)
        plan_exercises.append(
            {
                "exercise_id": str(exercise.id),
                "order": order,
                "target_sets": max(1, target_sets),
                "target_reps": str(target_reps),
                "rest_sec": max(0, rest_sec),
                "name_ru": exercise.name_ru,
                "weight_mode": item.get("weight_mode") or None,
                "note": str(item.get("note") or "").strip() or None,
            }
        )
        apply_exercise_intent(item, plan_exercises[-1])
        order += 1

    if not plan_exercises:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Не удалось найти упражнения для этого дня программы",
        )

    title = day.get("name") or day.get("title") or program.name
    phase_title = f"{title} · {phase['week_label']}"
    workout_type = (
        day.get("workout_type")
        or structure.get("workout_type")
        or program.workout_type
        or "custom"
    )
    return {
        **execution_fields(day, plan_exercises),
        "title": phase_title,
        "workout_type": workout_type,
        "day_index": day_index,
        "week_phase": phase["week_phase"],
        "week_in_cycle": phase["week_in_cycle"],
        "week_label": phase["week_label"],
        "week_rir": phase["week_rir"],
        "location": structure.get("location"),
        "equipment": list(structure.get("equipment") or []),
        "limitations": list(structure.get("limitations") or []),
        "exercises": plan_exercises,
    }


async def build_program_plan_for_user(
    session: AsyncSession,
    user: User,
    program: Program,
    *,
    day_index: int,
    scheduled_date: date,
    week_phase: str | None,
    include_saved_override: bool = True,
    include_personal_override: bool = True,
    consume_saved_override: bool = False,
    apply_readiness_adjustment: bool = True,
    cycle_readiness: object = None,
) -> dict[str, Any]:
    started_raw = (user.goals or {}).get("active_program_started_at")
    started_at: date | None = None
    if isinstance(started_raw, str) and len(started_raw) >= 10:
        try:
            started_at = date.fromisoformat(started_raw[:10])
        except ValueError:
            started_at = None
    active_id = str((user.goals or {}).get("active_program_id") or "")
    if active_id and active_id != str(program.id):
        started_at = scheduled_date
    elif started_at is None:
        started_at = scheduled_date
    recovery_week = illness_pause.recovery_light_week_active(user.goals or {})
    base_meta = (
        phase_meta_from_name("light")
        if recovery_week
        else phase_meta_from_name(week_phase)
        if week_phase
        else resolve_week_phase_meta(started_at, scheduled_date)
    )
    adjustment: dict[str, str] | None = None
    if apply_readiness_adjustment and cycle_training.cycle_training_enabled(
        user.goals,
        user.anthropometry,
    ):
        adjustment = cycle_training.adapt_week_phase(
            str(base_meta["week_phase"]),
            cycle_readiness,
        )
    base_phase = str(base_meta["week_phase"])
    effective_phase = adjustment["week_phase"] if adjustment else base_phase
    plan = await build_plan_from_program_day(
        session,
        program,
        day_index,
        program_started_at=started_at,
        today=scheduled_date,
        week_phase=effective_phase,
    )
    plan["base_week_phase"] = base_phase
    if adjustment:
        plan.update(adjustment)
    if recovery_week:
        plan["load_adjustment"] = "illness_recovery"
        plan["load_adjustment_label"] = "Восстановительная лёгкая неделя после болезни"
    if include_personal_override:
        plan = await workout_customization.apply_customizations(
            session, user_id=user.id, program_id=program.id, day_index=day_index,
            scheduled_date=scheduled_date, base_plan=plan, scopes=("program_day",),
        )
    if not include_saved_override:
        return with_readable_target_notes(plan)
    plan = await planned_workout.apply_saved_override(
        session,
        user_id=user.id,
        program_id=program.id,
        scheduled_date=scheduled_date,
        day_index=day_index,
        base_plan=plan,
        consume=consume_saved_override,
    )
    plan = await workout_customization.apply_customizations(
        session, user_id=user.id, program_id=program.id, day_index=day_index,
        scheduled_date=scheduled_date, base_plan=plan, scopes=("occurrence",),
    )
    return with_readable_target_notes(plan)


async def preview_program_plan(
    session: AsyncSession,
    user: User,
    *,
    program_id: uuid.UUID,
    day_index: int,
    scheduled_date: date,
    week_phase: str | None,
    cycle_readiness: object = None,
    include_saved_override: bool = True,
    include_personal_override: bool = True,
) -> dict[str, Any]:
    program = await session.scalar(
        select(Program).where(Program.id == program_id, Program.is_deleted.is_(False))
    )
    if program is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Программа не найдена")
    if not program_publication.is_accessible_to_user(
        program, (user.goals or {}).get("active_program_id"), user_id=user.id
    ):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Программа не найдена")
    return await build_program_plan_for_user(
        session,
        user,
        program,
        day_index=day_index,
        scheduled_date=scheduled_date,
        week_phase=week_phase,
        cycle_readiness=cycle_readiness,
        include_saved_override=include_saved_override,
        include_personal_override=include_personal_override,
    )


async def _plan_from_exercise_ids(
    session: AsyncSession,
    *,
    exercise_ids: list[uuid.UUID],
    sets_per_exercise: int,
    title: str | None,
    workout_type: str | None,
) -> dict[str, Any]:
    exercises = await _load_exercises_map(session, exercise_ids)
    plan_exercises: list[dict[str, Any]] = []
    for idx, eid in enumerate(exercise_ids, start=1):
        ex = exercises[eid]
        plan_exercises.append(
            {
                "exercise_id": str(ex.id),
                "order": idx,
                "target_sets": sets_per_exercise,
                "target_reps": "8-12",
                "rest_sec": 60,
                "name_ru": ex.name_ru,
            }
        )
    return {
        "title": title or "Своя тренировка",
        "workout_type": workout_type or "custom",
        "exercises": plan_exercises,
    }


def _create_set_slots(session: AsyncSession, workout_id: uuid.UUID, plan: dict[str, Any]) -> None:
    for item in plan.get("exercises") or []:
        methods = {row["set_number"]: row for row in item.get("set_methods", [])}
        for set_number in range(1, int(item.get("target_sets") or 3) + 1):
            parent = WorkoutSet(
                workout_id=workout_id, exercise_id=uuid.UUID(str(item["exercise_id"])),
                set_number=set_number, is_completed=False,
                rest_time_sec=int(item.get("rest_sec") if item.get("rest_sec") is not None else 60),
                weight_mode=item.get("weight_mode") or None, note=item.get("note") or None,
            )
            if set_number in methods:
                workout_execution.seed_method_parts(parent, methods[set_number])
            session.add(parent)


async def _lock_workout_idempotency_key(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    client_workout_id: uuid.UUID,
) -> None:
    """Serialize the same offline operation across API processes and clients."""
    key = f"workout:{user_id}:{client_workout_id}"
    await session.execute(
        select(func.pg_advisory_xact_lock(func.hashtextextended(key, 0)))
    )


class ProgramWorkoutDateOccupied(HTTPException):
    def __init__(self, *, offline: bool) -> None:
        detail = "Тренировка по этой программе на эту дату уже есть."
        if offline:
            detail += " Результат сохранён на устройстве"
        super().__init__(
            status_code=status.HTTP_409_CONFLICT,
            detail=detail,
        )


async def lock_program_workout_start(session: AsyncSession, user: User) -> None:
    """Serialize program starts and load the latest schedule under the owner lock."""
    await session.refresh(user, attribute_names=["goals"], with_for_update=True)


async def create_workout(session: AsyncSession, user: User, data: WorkoutCreate) -> Workout:
    # Rollback expires ORM attributes even with expire_on_commit=False. Keep the
    # stable identifier outside the transaction so the idempotency recovery path
    # never triggers implicit async IO by reading user.id after rollback.
    user_id = user.id
    if data.program_id is not None:
        await lock_program_workout_start(session, user)
    if data.client_workout_id is not None:
        await _lock_workout_idempotency_key(
            session,
            user_id=user_id,
            client_workout_id=data.client_workout_id,
        )
        existing = await session.scalar(
            select(Workout).where(
                Workout.user_id == user_id,
                Workout.client_workout_id == data.client_workout_id,
                Workout.is_deleted.is_(False),
            )
        )
        if existing is not None:
            workout_execution.require_execution_version(existing.plan, data.execution_version)
            if data.short_workout and not matches_short_workout(existing.plan or {}, data.short_workout):
                raise HTTPException(409, "На эту дату уже начата другая тренировка")
            return await _get_workout_for_user(
                session,
                workout_id=existing.id,
                user_id=user_id,
            )

    if data.program_id is not None and illness_pause.illness_status(user.goals or {})["active"]:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Сначала завершите паузу по болезни",
        )

    program: Program | None = None
    if data.program_id is not None:
        program = await session.scalar(
            select(Program).where(Program.id == data.program_id, Program.is_deleted.is_(False))
        )
        if program is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Программа не найдена")
        if not program_publication.is_accessible_to_user(
            program, (user.goals or {}).get("active_program_id"), user_id=user.id
        ):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Программа не найдена")

    if program is not None:
        occupied = await session.scalar(
            select(Workout.id).where(
                Workout.user_id == user_id,
                Workout.program_id == program.id,
                Workout.scheduled_date == data.scheduled_date,
                Workout.is_deleted.is_(False),
            ).limit(1)
        )
        if occupied is not None:
            raise ProgramWorkoutDateOccupied(offline=data.client_workout_id is not None)

    if program is not None and data.plan is not None:
        if data.short_workout and data.preparation is None:
            raise HTTPException(422, "Короткий вариант без сети требует сохранённый план")
        expected = await build_program_plan_for_user(
            session, user, program, day_index=data.day_index or data.plan.day_index or 1,
            scheduled_date=data.scheduled_date, week_phase=data.week_phase,
            cycle_readiness=data.cycle_readiness, consume_saved_override=False,
        )
        workout_execution.require_execution_version(expected, data.execution_version)
        from app.services.workout_preparation import validate_prepared_start
        await validate_prepared_start(session, user, program, data, expected)
        if (expected.get("customization_revisions") or {}) != data.plan.customization_revisions:
            raise HTTPException(409, "Личный план изменился после подготовки. Результат сохранён на устройстве")
        if expected.get("execution_version") == 2:
            workout_execution.validate_plan_edit(expected, _normalize_plan(data.plan))

    if data.plan is not None and data.plan.exercises:
        ids = [item.exercise_id for item in data.plan.exercises]
        ex_map = await _load_exercises_map(session, ids)
        plan = _normalize_plan(data.plan)
        for item in plan["exercises"]:
            eid = uuid.UUID(str(item["exercise_id"]))
            item.setdefault("name_ru", ex_map[eid].name_ru)
    elif program is not None and (data.day_index is not None or not data.exercise_ids):
        day_index = data.day_index or 1
        plan = await build_program_plan_for_user(
            session,
            user,
            program,
            day_index=day_index,
            scheduled_date=data.scheduled_date,
            week_phase=data.week_phase,
            consume_saved_override=True,
            cycle_readiness=data.cycle_readiness,
        )
    elif data.exercise_ids:
        plan = await _plan_from_exercise_ids(
            session,
            exercise_ids=data.exercise_ids,
            sets_per_exercise=data.sets_per_exercise,
            title=data.title,
            workout_type=data.workout_type,
        )
    else:
        plan = {
            "title": data.title or "Тренировка",
            "workout_type": data.workout_type or "custom",
            "exercises": [],
        }

    if data.short_workout:
        plan = apply_short_workout(plan, data.short_workout)
    await workout_execution.validate_method_exercises(session, plan)
    workout_execution.require_execution_version(plan, data.execution_version)
    workout = Workout(
        user_id=user_id,
        client_workout_id=data.client_workout_id,
        program_id=data.program_id,
        scheduled_date=data.scheduled_date,
        status="planned",
        started_at=datetime.now(UTC),
        title=plan.get("title") if data.short_workout else data.title or plan.get("title"),
        workout_type=data.workout_type or plan.get("workout_type"),
        plan=plan,
    )
    if data.program_id is not None:
        user.goals = mark_occurrence_started(user.goals or {}, data.scheduled_date)
        flag_modified(user, "goals")
    session.add(workout)
    try:
        # The unique idempotency constraint can fail during flush, before
        # commit, when two offline clients replay the same operation together.
        await session.flush()
        _create_set_slots(session, workout.id, plan)
        if program is not None:
            await workout_customization.consume_occurrence(session, user_id=user_id, program_id=program.id,
                day_index=data.day_index or int(plan.get("day_index") or 1), scheduled_date=data.scheduled_date)
        await session.commit()
    except IntegrityError:
        await session.rollback()
        if data.client_workout_id is None:
            raise
        existing = await session.scalar(
            select(Workout).where(
                Workout.user_id == user_id,
                Workout.client_workout_id == data.client_workout_id,
                Workout.is_deleted.is_(False),
            )
        )
        if existing is None:
            raise
        workout = existing
    return await _get_workout_for_user(session, workout_id=workout.id, user_id=user_id)


async def start_program_workout(
    session: AsyncSession,
    user: User,
    program_id: uuid.UUID,
    *,
    day_index: int = 1,
    scheduled_date: date | None = None,
    expected_original_date: date | None = None,
    week_phase: str | None = None,
    cycle_readiness: object = None,
    execution_version: int | None = None,
    short_workout: ShortWorkoutSelection | None = None,
) -> Workout:
    await lock_program_workout_start(session, user)
    program = await session.scalar(
        select(Program).where(Program.id == program_id, Program.is_deleted.is_(False))
    )
    if program is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Программа не найдена")
    if not program_publication.is_accessible_to_user(
        program, (user.goals or {}).get("active_program_id"), user_id=user.id
    ):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Программа не найдена")

    from app.services import scheduler

    local_day = scheduler.local_schedule_day(user.goals or {})
    target_date = scheduled_date or local_day
    existing = await session.scalar(
        select(Workout)
        .where(
            Workout.user_id == user.id,
            Workout.program_id == program_id,
            Workout.scheduled_date == target_date,
            Workout.is_deleted.is_(False),
        )
        .order_by(Workout.created_at.desc())
    )
    if existing is not None:
        workout_execution.require_execution_version(existing.plan, execution_version)
        if existing.status == "completed":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Тренировка по этой программе на сегодня уже выполнена",
            )
        if short_workout and not matches_short_workout(existing.plan or {}, short_workout):
            raise HTTPException(409, "На эту дату уже начата другая тренировка")
        return await _get_workout_for_user(
            session,
            workout_id=existing.id,
            user_id=user.id,
        )

    if expected_original_date is not None:
        current = (await scheduler.get_schedule_overview(session, user, local_day)).get("current")
        if current is None or (
            current["status"] not in {"scheduled", "missed"}
            or current["original_date"] != expected_original_date
            or current["target_date"] != target_date
            or current["program_id"] != program_id
            or current["day_index"] != day_index
        ):
            raise HTTPException(
                409, "Расписание изменилось. Обновите экран и выберите тренировку снова.",
            )

    payload = WorkoutCreate(
        execution_version=execution_version,
        scheduled_date=target_date,
        program_id=program_id,
        day_index=day_index,
        week_phase=week_phase,
        cycle_readiness=cycle_readiness,
        short_workout=short_workout,
    )
    return await create_workout(session, user, payload)


async def _advance_program_cursor_for_completed_workout(
    session: AsyncSession,
    user: User,
    workout: Workout,
) -> bool:
    """Advance the active program cursor once for its latest completed day.

    Completion is also retried by the offline queue. The cursor guard and the
    latest-completion check make this repair safe for repeated and delayed calls.
    """
    if workout.program_id is None:
        return False
    goals = dict(user.goals or {})
    if str(goals.get("active_program_id") or "") != str(workout.program_id):
        return False

    program = await session.scalar(
        select(Program).where(Program.id == workout.program_id, Program.is_deleted.is_(False))
    )
    if program is None:
        return False
    structure = program.structure if isinstance(program.structure, dict) else {}
    schedule = structure.get("schedule") or structure.get("days") or []
    if not isinstance(schedule, list) or not schedule:
        return False
    day_index = _program_day_index(workout, schedule)
    if day_index < 1:
        return False
    try:
        cursor_day = int(goals.get("active_program_next_day") or 0)
    except (TypeError, ValueError):
        cursor_day = 0
    if cursor_day != day_index:
        return False

    latest_completed_id = await session.scalar(
        select(Workout.id)
        .where(
            Workout.user_id == user.id,
            Workout.program_id == workout.program_id,
            Workout.status == "completed",
            Workout.is_deleted.is_(False),
        )
        .order_by(
            Workout.scheduled_date.desc(),
            Workout.completed_at.desc().nullslast(),
            Workout.created_at.desc(),
        )
        .limit(1)
    )
    if latest_completed_id != workout.id:
        return False

    plan = workout.plan if isinstance(workout.plan, dict) else {}
    effective_phase = str(plan.get("week_phase") or "").strip().lower()
    base_phase = str(plan.get("base_week_phase") or effective_phase).strip().lower()
    if base_phase not in {"light", "medium", "heavy"}:
        current_phase = str(goals.get("active_program_week_phase") or "").strip().lower()
        base_phase = current_phase if current_phase in {"light", "medium", "heavy"} else "medium"
    if cycle_training.phase_was_reduced(plan):
        goals["active_program_repeat_phase"] = base_phase

    next_day = (day_index % len(schedule)) + 1
    if next_day == 1 and day_index == len(schedule):
        repeat_phase = str(goals.get("active_program_repeat_phase") or "").strip().lower()
        phase = (
            base_phase
            if repeat_phase == base_phase
            else next_phase_after_split_cycle(base_phase)
        )
        goals.pop("active_program_repeat_phase", None)
        goals["active_program_phase_source"] = "manual"
        goals["active_program_workouts_in_phase"] = 0
        goals = illness_pause.finish_recovery_cycle(goals)
    else:
        phase = base_phase
        goals["active_program_workouts_in_phase"] = day_index
    goals["active_program_next_day"] = next_day
    goals["active_program_week_phase"] = phase
    user.goals = goals
    flag_modified(user, "goals")
    return True


async def complete_workout(
    session: AsyncSession,
    user: User,
    workout_id: uuid.UUID,
    data: WorkoutCompleteRequest,
) -> Workout:
    workout = await _get_workout_for_user(session, workout_id=workout_id, user_id=user.id)
    if workout.program_id is not None or (workout.plan or {}).get("execution_version") == 2:
        # Authentication may have loaded goals before another device saved settings.
        await session.refresh(user, attribute_names=["goals"], with_for_update=True)
        workout = await workout_execution.lock_workout(session, workout.id, user.id)
    if (workout.plan or {}).get("execution_version") == 2:
        workout_execution.require_execution_version(workout.plan, data.execution_version)
        require_active_plan_revision(workout.plan, data.active_plan_revision)
    if workout.status == "completed":
        # Also repairs cursors from older/client-only completion flows.
        repaired = await _advance_program_cursor_for_completed_workout(session, user, workout)
        if repaired:
            await session.commit()
            return await _get_workout_for_user(session, workout_id=workout.id, user_id=user.id)
        # Offline clients may retry after the server committed but the response was lost.
        return workout

    now = datetime.now(UTC)
    confirmed = data.completed_at.astimezone(UTC) if data.completed_at is not None else now
    if confirmed > now + timedelta(minutes=5):
        raise HTTPException(422, "Проверьте время устройства перед отправкой завершения")
    workout.status = "completed"
    workout.rpe = data.rpe
    workout.ai_notes = data.ai_notes
    workout.completed_at = confirmed
    if data.duration_sec is not None:
        workout.duration_sec = data.duration_sec
        workout.started_at = confirmed - timedelta(seconds=data.duration_sec)
    else:
        if workout.started_at is None:
            workout.started_at = confirmed
        started = workout.started_at
        if started.tzinfo is None:
            started = started.replace(tzinfo=UTC)
        workout.duration_sec = max(0, int((confirmed - started).total_seconds()))

    # AsyncSessionLocal has autoflush disabled. Persist the completed status in
    # this transaction before the latest-completion guard queries the database.
    await session.flush()
    await _advance_program_cursor_for_completed_workout(session, user, workout)
    await session.commit()
    return await _get_workout_for_user(session, workout_id=workout.id, user_id=user.id)


async def list_workout_history(
    session: AsyncSession,
    user: User,
    *,
    date_from: date | None = None,
    date_to: date | None = None,
    limit: int = 100,
    offset: int = 0,
) -> tuple[list[Workout], int]:
    filters = [Workout.user_id == user.id, Workout.is_deleted.is_(False)]
    if date_from is not None:
        filters.append(Workout.scheduled_date >= date_from)
    if date_to is not None:
        filters.append(Workout.scheduled_date <= date_to)

    total = await session.scalar(select(func.count()).select_from(Workout).where(*filters))
    result = await session.execute(
        select(Workout)
        .options(selectinload(Workout.sets))
        .where(*filters)
        .order_by(Workout.scheduled_date.desc(), Workout.created_at.desc())
        .limit(limit)
        .offset(offset)
    )
    return list(result.scalars().all()), int(total or 0)


async def add_workout_set(
    session: AsyncSession,
    user: User,
    workout_id: uuid.UUID,
    data: WorkoutSetCreate,
) -> WorkoutSet:
    workout = await _get_workout_for_user(session, workout_id=workout_id, user_id=user.id)
    if (workout.plan or {}).get("execution_version") == 2 or data.execution_version == 2 or data.execution_kind != "standard" or data.parts:
        return await workout_execution.save_execution_set(session, user, workout.id, data)
    exercise = await session.scalar(
        select(Exercise).where(Exercise.id == data.exercise_id, Exercise.is_deleted.is_(False))
    )
    if exercise is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Упражнение не найдено")

    existing = await session.scalar(
        select(WorkoutSet).where(
            WorkoutSet.workout_id == workout.id,
            WorkoutSet.exercise_id == data.exercise_id,
            WorkoutSet.set_number == data.set_number,
            WorkoutSet.is_deleted.is_(False),
        )
    )
    if existing is not None:
        existing.reps = data.reps
        existing.weight = data.weight
        existing.weight_mode = data.weight_mode
        existing.rest_time_sec = data.rest_time_sec
        existing.duration_sec = data.duration_sec
        existing.note = data.note
        existing.machine_params = data.machine_params
        existing.is_completed = data.is_completed
        await session.commit()
        await session.refresh(existing)
        return existing

    workout_set = WorkoutSet(
        workout_id=workout.id,
        exercise_id=data.exercise_id,
        set_number=data.set_number,
        reps=data.reps,
        weight=data.weight,
        weight_mode=data.weight_mode,
        rest_time_sec=data.rest_time_sec,
        duration_sec=data.duration_sec,
        note=data.note,
        machine_params=data.machine_params,
        is_completed=data.is_completed,
    )
    session.add(workout_set)
    if workout.started_at is None:
        workout.started_at = datetime.now(UTC)
    await session.commit()
    await session.refresh(workout_set)
    return workout_set


async def update_workout(
    session: AsyncSession,
    user: User,
    workout_id: uuid.UUID,
    data: WorkoutUpdateRequest,
) -> Workout:
    """Update notes/RPE without changing completion timestamps or schedule."""
    workout = await _get_workout_for_user(session, workout_id=workout_id, user_id=user.id)
    workout.rpe = data.rpe
    workout.ai_notes = data.ai_notes
    await session.commit()
    return await _get_workout_for_user(session, workout_id=workout.id, user_id=user.id)


async def delete_workout(
    session: AsyncSession,
    user: User,
    workout_id: uuid.UUID,
) -> None:
    """Soft-delete a workout and its sets so it disappears from all progress metrics."""
    candidate = (await session.execute(
        select(Workout.program_id, Workout.is_deleted)
        .where(Workout.id == workout_id, Workout.user_id == user.id)
    )).one_or_none()
    if candidate is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Тренировка не найдена")
    if candidate.is_deleted:
        return
    if candidate.program_id is not None:
        # Match completion's lock order when both the profile and workout may change.
        await session.refresh(user, attribute_names=["goals"], with_for_update=True)
    workout = await workout_execution.lock_workout(session, workout_id, user.id, include_deleted=True)
    if workout.is_deleted:
        return
    await _rollback_program_cursor_for_deleted_workout(session, user, workout)
    now = datetime.now(UTC)
    workout.is_deleted = True
    workout.updated_at = now
    for workout_set in workout.sets:
        workout_set.is_deleted = True
        workout_set.updated_at = now
    await session.commit()


def _program_day_index(workout: Workout, schedule: list[Any]) -> int:
    """Resolve a program day for current and legacy workout snapshots."""
    plan = workout.plan or {}
    try:
        day_index = int(plan.get("day_index") or 0)
    except (TypeError, ValueError):
        day_index = 0
    if 1 <= day_index <= len(schedule):
        return day_index

    # Older snapshots may not contain day_index. Match their title to the
    # program schedule, ignoring the appended load-phase suffix.
    workout_title = str(plan.get("title") or workout.title or "").split(" · ", 1)[0].strip().casefold()
    if not workout_title:
        return 0
    for position, raw_day in enumerate(schedule, start=1):
        if not isinstance(raw_day, dict):
            continue
        title = str(raw_day.get("name") or raw_day.get("title") or "").strip().casefold()
        if title and title == workout_title:
            try:
                explicit = int(raw_day.get("day_index", raw_day.get("day", position)))
            except (TypeError, ValueError):
                explicit = position
            return explicit if 1 <= explicit <= len(schedule) else position
    return 0


async def _rollback_program_cursor_for_deleted_workout(
    session: AsyncSession,
    user: User,
    workout: Workout,
) -> None:
    """Make a deleted completed program workout the next workout again.

    Deletion means that the program day is no longer completed. This must not
    depend on whether another workout was created later or whether a client-side
    cursor update arrived out of order.
    """
    if workout.program_id is None or workout.status != "completed":
        return
    goals = dict(user.goals or {})
    if str(goals.get("active_program_id") or "") != str(workout.program_id):
        return
    program = await session.scalar(
        select(Program).where(Program.id == workout.program_id, Program.is_deleted.is_(False))
    )
    if program is None:
        return
    schedule = (program.structure or {}).get("schedule") or (program.structure or {}).get("days")
    if not isinstance(schedule, list) or not schedule:
        return
    day_index = _program_day_index(workout, schedule)
    if day_index < 1:
        return

    plan = workout.plan or {}
    phase = str(plan.get("base_week_phase") or plan.get("week_phase") or "").strip().lower()
    if phase not in {"light", "medium", "heavy"}:
        current_phase = str(goals.get("active_program_week_phase") or "").strip().lower()
        phase = current_phase if current_phase in {"light", "medium", "heavy"} else "medium"

    goals["active_program_next_day"] = day_index
    goals["active_program_week_phase"] = phase
    goals["active_program_phase_source"] = "manual"
    # Before day N, exactly N-1 days of the split phase have been completed.
    goals["active_program_workouts_in_phase"] = day_index - 1
    user.goals = goals


async def get_workout(session: AsyncSession, user: User, workout_id: uuid.UUID) -> Workout:
    return await _get_workout_for_user(session, workout_id=workout_id, user_id=user.id)


async def get_operational_workout(
    session: AsyncSession,
    user: User,
    workout_id: uuid.UUID,
    *,
    local_day: date,
) -> Workout | None:
    """Return only a workout that FREE needs to continue today's workflow.

    A missing UUID, another user's workout and protected history deliberately
    produce the same result so the access boundary does not reveal existence.
    Planned workouts remain recoverable even when an offline client reconnects
    after the scheduled day.
    """

    result = await session.execute(
        select(Workout)
        .options(selectinload(Workout.sets))
        .where(
            Workout.id == workout_id,
            Workout.user_id == user.id,
            Workout.is_deleted.is_(False),
            or_(
                Workout.status == "planned",
                Workout.scheduled_date >= local_day,
            ),
        )
    )
    return result.scalar_one_or_none()


async def update_workout_plan(
    session: AsyncSession,
    user: User,
    workout_id: uuid.UUID,
    data: WorkoutPlan,
) -> Workout:
    """Persist exercise replacements and keep empty set slots aligned with the plan."""
    workout = await _get_workout_for_user(session, workout_id=workout_id, user_id=user.id)
    if (workout.plan or {}).get("execution_version") == 2:
        workout = await workout_execution.lock_workout(session, workout.id, user.id)
        workout_execution.require_execution_version(workout.plan, data.execution_version)
        require_active_plan_revision(workout.plan, None)
    if workout.status == "completed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="План завершённой тренировки нельзя изменить",
        )

    from app.services.workout_target_compatibility import restore_omitted_targets

    plan = _normalize_plan(restore_omitted_targets(data, workout.plan or {}))
    workout_execution.validate_plan_edit(workout.plan or {}, plan)
    try:
        plan = _normalize_plan(with_readable_target_notes(plan))
    except ValidationError as exc:
        raise HTTPException(422, "Сократите заметку: вместе с описанием цели она слишком длинная") from exc
    exercise_ids = [uuid.UUID(str(item["exercise_id"])) for item in plan["exercises"]]
    if len(exercise_ids) != len(set(exercise_ids)):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="В плане повторяются упражнения")
    await _load_exercises_map(session, exercise_ids)

    from app.services.workout_plan_sets import align_replacement_slots

    await align_replacement_slots(session, workout, plan)

    workout.plan = plan
    await session.commit()
    await session.refresh(workout)
    return workout
