"""Offline retries must converge on one server-side workout state."""

from datetime import date
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError

from app.models.program import Program
from app.models.user import User
from app.models.workout import Workout
from app.schemas.workout import WorkoutCompleteRequest, WorkoutCreate
from app.services import workout_service


class NoCommitSession:
    async def commit(self) -> None:
        raise AssertionError("an idempotent completion must not write again")


@pytest.mark.asyncio
async def test_create_workout_recovers_when_idempotency_conflict_happens_on_flush(
    monkeypatch,
) -> None:
    class RollbackExpiringUser:
        def __init__(self) -> None:
            self._id = uuid4()
            self.expired = False
            self.goals = {}

        @property
        def id(self):
            if self.expired:
                raise AssertionError("user.id was read after rollback")
            return self._id

    user = RollbackExpiringUser()
    client_workout_id = uuid4()
    existing = Workout(
        id=uuid4(),
        user_id=user.id,
        client_workout_id=client_workout_id,
        scheduled_date=date(2026, 9, 22),
        status="planned",
        plan={},
    )
    session = MagicMock()
    session.execute = AsyncMock()
    session.scalar = AsyncMock(side_effect=[None, existing])
    session.flush = AsyncMock(
        side_effect=IntegrityError("INSERT", {}, RuntimeError("duplicate"))
    )
    session.rollback = AsyncMock()
    session.commit = AsyncMock()

    async def expire_user() -> None:
        user.expired = True

    session.rollback.side_effect = expire_user

    async def fake_get(*_args, **_kwargs):
        return existing

    monkeypatch.setattr(workout_service, "_get_workout_for_user", fake_get)

    result = await workout_service.create_workout(
        session,
        user,  # type: ignore[arg-type]
        WorkoutCreate(
            scheduled_date=date(2026, 9, 22),
            client_workout_id=client_workout_id,
        ),
    )

    assert result is existing
    session.execute.assert_awaited_once()
    session.rollback.assert_awaited_once()
    session.commit.assert_not_awaited()


@pytest.mark.asyncio
async def test_complete_workout_returns_existing_completed_snapshot(monkeypatch) -> None:
    user = User(id=uuid4(), telegram_id=None, anthropometry={}, goals={})
    workout = Workout(
        id=uuid4(),
        user_id=user.id,
        scheduled_date=date(2026, 8, 13),
        status="completed",
        plan={},
        rpe=7,
    )

    async def fake_get(*_args, **_kwargs):
        return workout

    monkeypatch.setattr(workout_service, "_get_workout_for_user", fake_get)
    result = await workout_service.complete_workout(
        NoCommitSession(),  # type: ignore[arg-type]
        user,
        workout.id,
        WorkoutCompleteRequest(rpe=9),
    )
    assert result is workout
    assert result.rpe == 7


@pytest.mark.asyncio
async def test_start_program_rejects_second_workout_after_completion() -> None:
    user = User(id=uuid4(), telegram_id=None, anthropometry={}, goals={})
    program = Program(
        id=uuid4(),
        name="Тестовая программа",
        description="",
        target_level="beginner",
        duration_weeks=4,
        structure={"schedule": []},
        is_template=True,
        publication_status="published",
        program_key="test-program",
        version=1,
        is_current=True,
    )
    completed = Workout(
        id=uuid4(),
        user_id=user.id,
        program_id=program.id,
        scheduled_date=date(2026, 8, 24),
        status="completed",
        plan={},
    )
    session = AsyncMock()
    session.scalar = AsyncMock(side_effect=[program, completed])

    with pytest.raises(HTTPException) as exc_info:
        await workout_service.start_program_workout(
            session,
            user,
            program.id,
            scheduled_date=date(2026, 8, 24),
        )

    assert exc_info.value.status_code == 409


def four_day_program(program_id) -> Program:
    return Program(
        id=program_id,
        name="Четыре дня",
        description="",
        target_level="intermediate",
        duration_weeks=8,
        structure={
            "schedule": [
                {"day_index": index, "name": f"День {index}", "exercises": []}
                for index in range(1, 5)
            ]
        },
        is_template=True,
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("initial_status", ["planned", "completed"])
async def test_completion_advances_or_repairs_program_cursor(monkeypatch, initial_status: str) -> None:
    user_id, program_id, workout_id = uuid4(), uuid4(), uuid4()
    user = User(
        id=user_id,
        telegram_id=None,
        anthropometry={},
        goals={
            "active_program_id": str(program_id),
            "active_program_next_day": 3,
            "active_program_week_phase": "medium",
            "active_program_phase_source": "auto",
            "active_program_workouts_in_phase": 2,
        },
    )
    workout = Workout(
        id=workout_id,
        user_id=user_id,
        program_id=program_id,
        scheduled_date=date(2026, 8, 24),
        status=initial_status,
        plan={"day_index": 3, "week_phase": "medium"},
    )

    async def fake_get(*_args, **_kwargs):
        return workout

    monkeypatch.setattr(workout_service, "_get_workout_for_user", fake_get)
    session = AsyncMock()
    session.scalar = AsyncMock(side_effect=[workout, four_day_program(program_id), workout_id])

    result = await workout_service.complete_workout(
        session,
        user,
        workout_id,
        WorkoutCompleteRequest(rpe=8),
    )

    assert result.status == "completed"
    assert user.goals["active_program_next_day"] == 4
    assert user.goals["active_program_week_phase"] == "medium"
    assert user.goals["active_program_workouts_in_phase"] == 3
    session.commit.assert_awaited_once()


@pytest.mark.asyncio
async def test_completion_wraps_program_and_phase(monkeypatch) -> None:
    user_id, program_id, workout_id = uuid4(), uuid4(), uuid4()
    user = User(
        id=user_id,
        telegram_id=None,
        anthropometry={},
        goals={
            "active_program_id": str(program_id),
            "active_program_next_day": 4,
            "active_program_week_phase": "medium",
            "active_program_phase_source": "auto",
            "active_program_workouts_in_phase": 3,
        },
    )
    workout = Workout(
        id=workout_id,
        user_id=user_id,
        program_id=program_id,
        scheduled_date=date(2026, 8, 26),
        status="planned",
        plan={"day_index": 4, "week_phase": "medium"},
    )

    async def fake_get(*_args, **_kwargs):
        return workout

    monkeypatch.setattr(workout_service, "_get_workout_for_user", fake_get)
    session = AsyncMock()
    session.scalar = AsyncMock(side_effect=[workout, four_day_program(program_id), workout_id])

    await workout_service.complete_workout(
        session,
        user,
        workout_id,
        WorkoutCompleteRequest(),
    )

    assert user.goals["active_program_next_day"] == 1
    assert user.goals["active_program_week_phase"] == "heavy"
    assert user.goals["active_program_phase_source"] == "manual"
    assert user.goals["active_program_workouts_in_phase"] == 0


@pytest.mark.asyncio
async def test_completion_flushes_before_latest_completed_guard(monkeypatch) -> None:
    user_id, program_id, workout_id = uuid4(), uuid4(), uuid4()
    user = User(
        id=user_id,
        telegram_id=None,
        anthropometry={},
        goals={
            "active_program_id": str(program_id),
            "active_program_next_day": 4,
            "active_program_week_phase": "medium",
            "active_program_phase_source": "auto",
            "active_program_workouts_in_phase": 3,
        },
    )
    workout = Workout(
        id=workout_id,
        user_id=user_id,
        program_id=program_id,
        scheduled_date=date(2026, 8, 26),
        status="planned",
        plan={"day_index": 4, "week_phase": "medium"},
    )

    async def fake_get(*_args, **_kwargs):
        return workout

    monkeypatch.setattr(workout_service, "_get_workout_for_user", fake_get)
    session = AsyncMock()
    flushed = False

    async def mark_flushed() -> None:
        nonlocal flushed
        flushed = True

    async def scalar_after_flush(*_args, **_kwargs):
        if session.scalar.await_count == 1:
            return workout
        if session.scalar.await_count == 2:
            return four_day_program(program_id)
        return workout_id if flushed else uuid4()

    session.flush.side_effect = mark_flushed
    session.scalar.side_effect = scalar_after_flush

    await workout_service.complete_workout(
        session,
        user,
        workout_id,
        WorkoutCompleteRequest(),
    )

    session.flush.assert_awaited_once()
    assert user.goals["active_program_next_day"] == 1
    assert user.goals["active_program_week_phase"] == "heavy"


@pytest.mark.asyncio
async def test_scheduled_start_rejects_card_for_an_occurrence_moved_on_another_device(monkeypatch):
    from app.services import scheduler

    original = date(2026, 11, 11)
    moved = date(2026, 11, 13)
    user = User(id=uuid4(), telegram_id=None, anthropometry={}, goals={})
    program = four_day_program(uuid4())
    program.publication_status = "published"
    user.goals = {"active_program_id": str(program.id), "active_program_next_day": 2}
    session = AsyncMock()
    session.scalar = AsyncMock(side_effect=[program, None])
    monkeypatch.setattr(scheduler, "get_schedule_overview", AsyncMock(return_value={
        "current": {
            "original_date": original, "target_date": moved, "program_id": program.id,
            "day_index": 2, "status": "scheduled",
        }
    }))
    create = AsyncMock()
    monkeypatch.setattr(workout_service, "create_workout", create)
    with pytest.raises(HTTPException) as error:
        await workout_service.start_program_workout(
            session, user, program.id, day_index=2, scheduled_date=original,
            expected_original_date=original,
        )
    assert error.value.status_code == 409
    create.assert_not_awaited()


@pytest.mark.asyncio
async def test_scheduled_start_can_resume_already_created_workout_after_schedule_moves(monkeypatch):
    from app.services import scheduler

    day = date(2026, 11, 11)
    user = User(id=uuid4(), telegram_id=None, anthropometry={}, goals={})
    program = four_day_program(uuid4())
    program.publication_status = "published"
    user.goals = {"active_program_id": str(program.id), "active_program_next_day": 2}
    existing = Workout(
        id=uuid4(), user_id=user.id, program_id=program.id, scheduled_date=day,
        status="planned", plan={"day_index": 2},
    )
    session = AsyncMock()
    session.scalar = AsyncMock(side_effect=[program, existing])
    overview = AsyncMock()
    monkeypatch.setattr(scheduler, "get_schedule_overview", overview)
    monkeypatch.setattr(workout_service, "_get_workout_for_user", AsyncMock(return_value=existing))

    assert await workout_service.start_program_workout(
        session, user, program.id, day_index=2, scheduled_date=day,
        expected_original_date=day,
    ) is existing
    overview.assert_not_awaited()
