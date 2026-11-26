"""Deleting a program workout must restore that exact day in the cycle."""

from datetime import date, time
from uuid import uuid4

import pytest
from fastapi import Depends, FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.database import get_db
from app.deps import get_current_user
from app.models.program import Program
from app.models.user import User
from app.models.workout import Workout, WorkoutSet
from app.routers import workouts
from app.services import scheduler, workout_service
from app.services.workout_service import _rollback_program_cursor_for_deleted_workout
from tests.test_workout_customization import database as database


class ProgramSession:
    def __init__(self, program: Program) -> None:
        self.program = program

    async def scalar(self, _query):
        return self.program


def ppl6_program(program_id) -> Program:
    names = ["Жим A", "Тяга A", "Ноги A", "Жим B", "Тяга B", "Ноги B"]
    return Program(
        id=program_id,
        name="PPL 6",
        workout_type="strength",
        structure={
            "schedule": [
                {"day_index": index, "name": name, "exercises": []}
                for index, name in enumerate(names, start=1)
            ]
        },
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("status", ["planned", "skipped", "completed"])
async def test_only_deleting_a_completed_workout_rewinds_the_latest_profile(database, status):
    session, owner, _, program, exercise, *_ = database
    program.structure = ppl6_program(program.id).structure
    owner.goals = {
        "active_program_id": str(program.id),
        "active_program_next_day": 4,
        "active_program_week_phase": "heavy",
        "active_program_phase_source": "auto",
        "active_program_workouts_in_phase": 3,
    }
    workout = Workout(
        user_id=owner.id, program_id=program.id, status=status,
        scheduled_date=date(2026, 10, 19), plan={"day_index": 1, "week_phase": "medium"},
        sets=[WorkoutSet(exercise_id=exercise.id, set_number=1, reps=8)],
    )
    session.add(workout)
    await session.commit()
    factory = async_sessionmaker(session.bind, expire_on_commit=False)
    async with factory() as deletion, factory() as settings:
        stale_owner = await deletion.get(User, owner.id)
        settings_owner = await settings.get(User, owner.id)
        assert stale_owner is not None and settings_owner is not None
        newest_schedule = await scheduler.update_workout_schedule_settings(
            settings, settings_owner, days={1, 4}, start_time=time(19, 30),
        )
        await workout_service.delete_workout(deletion, stale_owner, workout.id)

    await session.refresh(owner, attribute_names=["goals"])
    await session.refresh(workout, attribute_names=["is_deleted", "sets"])
    assert workout.is_deleted and all(row.is_deleted for row in workout.sets)
    expected = (1, "medium", "manual", 0) if status == "completed" else (4, "heavy", "auto", 3)
    assert (
        owner.goals["active_program_next_day"],
        owner.goals["active_program_week_phase"],
        owner.goals["active_program_phase_source"],
        owner.goals["active_program_workouts_in_phase"],
    ) == expected
    assert scheduler.workout_schedule_settings(owner.goals) == newest_schedule


@pytest.mark.asyncio
async def test_repeating_delete_does_not_rewind_program_twice(database):
    session, owner, other, program, *_ = database
    program.structure = ppl6_program(program.id).structure
    owner.goals = {"active_program_id": str(program.id), "active_program_next_day": 2}
    workout = Workout(
        user_id=owner.id, program_id=program.id, status="completed",
        scheduled_date=date(2026, 10, 19), plan={"day_index": 1, "week_phase": "medium"},
    )
    session.add(workout)
    await session.commit()
    owner_id = owner.id
    factory = async_sessionmaker(session.bind, expire_on_commit=False)

    async def request_session():
        async with factory() as client_session:
            yield client_session

    async def request_user(client_session: AsyncSession = Depends(get_db)):
        return await client_session.get(User, owner_id)

    app = FastAPI()
    app.include_router(workouts.router)
    app.dependency_overrides[get_db] = request_session
    app.dependency_overrides[get_current_user] = request_user
    path = f"/workouts/{workout.id}"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.delete(path)).status_code == 204
        await session.refresh(owner, attribute_names=["goals"])
        await session.refresh(workout, attribute_names=["is_deleted", "updated_at"])
        assert workout.is_deleted and owner.goals["active_program_next_day"] == 1
        deleted_at = workout.updated_at

        owner.goals = {**owner.goals, "active_program_next_day": 3}
        await session.commit()
        assert (await client.delete(path)).status_code == 204
        assert (await client.delete(f"/workouts/{uuid4()}")).status_code == 404
        owner_id = other.id
        assert (await client.delete(path)).status_code == 404

    await session.refresh(owner, attribute_names=["goals"])
    await session.refresh(workout, attribute_names=["updated_at"])
    assert owner.goals["active_program_next_day"] == 3
    assert workout.updated_at == deleted_at


@pytest.mark.asyncio
async def test_deleting_pull_b_restores_pull_b_instead_of_legs_b() -> None:
    user_id, program_id = uuid4(), uuid4()
    user = User(
        id=user_id,
        telegram_id=None,
        anthropometry={},
        goals={
            "active_program_id": str(program_id),
            "active_program_next_day": 6,
            "active_program_week_phase": "medium",
            "active_program_workouts_in_phase": 5,
        },
    )
    pull_b = Workout(
        id=uuid4(),
        user_id=user_id,
        program_id=program_id,
        scheduled_date=date(2026, 8, 13),
        status="completed",
        title="Тяга B · Средняя",
        plan={"day_index": 5, "week_phase": "medium", "title": "Тяга B · Средняя"},
    )

    await _rollback_program_cursor_for_deleted_workout(
        ProgramSession(ppl6_program(program_id)),  # type: ignore[arg-type]
        user,
        pull_b,
    )

    assert user.goals["active_program_next_day"] == 5
    assert user.goals["active_program_week_phase"] == "medium"
    assert user.goals["active_program_workouts_in_phase"] == 4


@pytest.mark.asyncio
async def test_rollback_does_not_require_cursor_to_point_to_expected_next_day() -> None:
    """Out-of-order client updates and later rows must not suppress deletion rollback."""
    user_id, program_id = uuid4(), uuid4()
    user = User(
        id=user_id,
        telegram_id=None,
        anthropometry={},
        goals={
            "active_program_id": str(program_id),
            "active_program_next_day": 2,
            "active_program_week_phase": "light",
            "active_program_workouts_in_phase": 1,
        },
    )
    deleted = Workout(
        id=uuid4(),
        user_id=user_id,
        program_id=program_id,
        scheduled_date=date(2026, 8, 10),
        status="completed",
        plan={"day_index": 5, "week_phase": "heavy", "title": "Тяга B · Тяжёлая"},
    )

    await _rollback_program_cursor_for_deleted_workout(
        ProgramSession(ppl6_program(program_id)),  # type: ignore[arg-type]
        user,
        deleted,
    )

    assert user.goals["active_program_next_day"] == 5
    assert user.goals["active_program_week_phase"] == "heavy"
    assert user.goals["active_program_workouts_in_phase"] == 4


@pytest.mark.asyncio
async def test_legacy_snapshot_resolves_program_day_by_title() -> None:
    user_id, program_id = uuid4(), uuid4()
    user = User(
        id=user_id,
        telegram_id=None,
        anthropometry={},
        goals={"active_program_id": str(program_id), "active_program_next_day": 6},
    )
    legacy = Workout(
        id=uuid4(),
        user_id=user_id,
        program_id=program_id,
        scheduled_date=date(2026, 8, 13),
        status="completed",
        title="Тяга B · Средняя",
        plan={"title": "Тяга B · Средняя"},
    )

    await _rollback_program_cursor_for_deleted_workout(
        ProgramSession(ppl6_program(program_id)),  # type: ignore[arg-type]
        user,
        legacy,
    )

    assert user.goals["active_program_next_day"] == 5
    assert user.goals["active_program_workouts_in_phase"] == 4


@pytest.mark.asyncio
async def test_deleting_workout_from_inactive_program_does_not_move_active_cursor() -> None:
    user_id, active_program_id, deleted_program_id = uuid4(), uuid4(), uuid4()
    user = User(
        id=user_id,
        telegram_id=None,
        anthropometry={},
        goals={"active_program_id": str(active_program_id), "active_program_next_day": 3},
    )
    deleted = Workout(
        id=uuid4(),
        user_id=user_id,
        program_id=deleted_program_id,
        scheduled_date=date(2026, 8, 13),
        status="completed",
        plan={"day_index": 5, "week_phase": "medium"},
    )

    await _rollback_program_cursor_for_deleted_workout(
        ProgramSession(ppl6_program(deleted_program_id)),  # type: ignore[arg-type]
        user,
        deleted,
    )

    assert user.goals["active_program_next_day"] == 3
