from datetime import date

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import select

from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.core.security import TelegramUser, create_access_token
from app.models.body_measurement import BodyMeasurement
from app.models.exercise import Exercise
from app.models.program import Program
from app.models.user import User
from app.models.user_exercise_note import UserExerciseNote
from app.models.workout import Workout
from app.routers.users import router
from app.services.auth_service import authenticate_telegram_user
from tests.test_telegram_link import database as database


@pytest.mark.asyncio
async def test_self_deletion_requires_the_current_owner_and_confirmation(database):
    session, owner, other, _ = database
    telegram_id = 123456789
    owner.telegram_id = telegram_id
    owner.username = "delete_fixture"
    owner.goals = {"_merged_from_user_ids": [str(other.id)]}
    old = User(merged_into_user_id=owner.id, is_deleted=True, anthropometry={"weight_kg": 76})
    program = Program(name="Личная программа", owner_id=owner.id, is_template=False)
    exercise = Exercise(name_ru="Тестовое упражнение", muscle_group="грудь")
    session.add_all([old, program, exercise])
    await session.flush()
    session.add_all([
        BodyMeasurement(user_id=owner.id, date=date(2026, 12, 15), weight_kg=72),
        BodyMeasurement(user_id=other.id, date=date(2026, 12, 15), weight_kg=68),
        Workout(user_id=owner.id, scheduled_date=date(2026, 12, 15), title="Своё"),
        Workout(user_id=old.id, scheduled_date=date(2026, 12, 15), title="До объединения"),
        Workout(user_id=other.id, program_id=program.id, scheduled_date=date(2026, 12, 15), title="Чужое"),
        UserExerciseNote(user_id=owner.id, exercise_id=exercise.id, note="Личная заметка"),
        UserExerciseNote(user_id=other.id, exercise_id=exercise.id, note="Заметка другого пользователя"),
    ])
    await session.commit()

    app = FastAPI()
    app.include_router(router)
    settings = Settings(jwt_secret="isolated-test-only-account-deletion-key")

    async def test_session():
        yield session

    app.dependency_overrides[get_db] = test_session
    app.dependency_overrides[get_settings] = lambda: settings
    headers = {"Authorization": f"Bearer {create_access_token(subject=str(owner.id), settings=settings)}"}
    request = {"expected_owner": str(owner.id), "confirmation": "УДАЛИТЬ"}
    path = "/users/me/delete"
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.post(path, json=request)).status_code in {401, 403}
        assert (await client.post(path, json={**request, "confirmation": ""}, headers=headers)).status_code == 422
        assert (await client.post(path, json={**request, "expected_owner": str(other.id)}, headers=headers)).status_code == 409
        assert not owner.is_deleted and not other.is_deleted

        deleted = await client.post(path, json=request, headers=headers)
        assert deleted.status_code == 200
        assert set(deleted.json()["removed_owner_ids"]) == {str(owner.id), str(old.id)}
        assert deleted.headers["Cache-Control"] == "no-store"
        assert (await client.get("/users/me", headers=headers)).status_code == 401
        assert (await client.post(path, json=request, headers=headers)).status_code == 401

    await session.refresh(owner)
    await session.refresh(old)
    await session.refresh(other)
    assert owner.is_deleted and old.is_deleted and not other.is_deleted
    assert owner.telegram_id is owner.auth_email is owner.username is None
    assert owner.anthropometry == old.anthropometry == {}
    workouts = (await session.scalars(select(Workout))).all()
    assert [(row.user_id, row.title, row.program_id) for row in workouts] == [(other.id, "Чужое", None)]
    assert [row.user_id for row in await session.scalars(select(BodyMeasurement))] == [other.id]
    assert [row.user_id for row in await session.scalars(select(UserExerciseNote))] == [other.id]
    assert (await session.scalars(select(Program))).all() == []

    new_user, _ = await authenticate_telegram_user(session, TelegramUser(id=telegram_id), settings)
    assert new_user.id not in {owner.id, old.id, other.id}
