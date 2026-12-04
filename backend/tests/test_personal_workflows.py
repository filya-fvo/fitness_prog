from datetime import date
from decimal import Decimal

import pytest
from fastapi import HTTPException

from app.models.body_measurement import BodyMeasurement
from app.models.exercise import Exercise
from app.models.workout import Workout
from app.schemas.program import PersonalProgramCreate
from app.services import exercise_notes, program_sharing
from app.services.diary_export import measurements_csv, workouts_csv
from app.services.program_service import create_personal_program
from tests.test_telegram_link import database as isolated_diary_db  # noqa: F401


@pytest.mark.asyncio
async def test_exercise_note_is_owned_and_can_be_cleared(isolated_diary_db):  # noqa: F811
    session, owner, other, _ = isolated_diary_db
    exercise = Exercise(name_ru="Жим", muscle_group="chest")
    session.add(exercise)
    await session.commit()
    await exercise_notes.save_note(session, owner.id, exercise.id, "Сиденье 4")
    await exercise_notes.save_note(session, other.id, exercise.id, "Сиденье 2")
    await exercise_notes.save_note(session, owner.id, exercise.id, "")
    assert await exercise_notes.get_note(session, owner.id, exercise.id) == ""
    assert await exercise_notes.get_note(session, other.id, exercise.id) == "Сиденье 2"


@pytest.mark.asyncio
async def test_only_owner_enables_share_and_recipient_gets_private_weight_free_copy(isolated_diary_db):  # noqa: F811
    session, owner, other, _ = isolated_diary_db
    exercise = Exercise(name_ru="Жим", muscle_group="chest", equipment="barbell")
    session.add(exercise)
    await session.commit()
    source = await create_personal_program(session, user_id=owner.id, data=PersonalProgramCreate.model_validate({
        "name": "Жим и техника", "location": "gym", "days": [{
            "name": "Жим", "exercises": [{
                "exercise_id": exercise.id, "sets": 3, "reps": "7-9",
                "target": {"kind": "weight_reps", "target_weight": 77.5, "reps_min": 7, "reps_max": 9},
                "set_methods": [{"set_number": 2, "kind": "drop", "parts": [
                    {"target_reps": 5, "target_weight": 75}, {"target_reps": 6, "target_weight": 65},
                ]}],
            }],
        }],
    }))
    with pytest.raises(HTTPException, match="Программа не найдена"):
        await program_sharing.owner_link(session, other.id, source.id, enabled=True)
    token = await program_sharing.owner_link(session, owner.id, source.id, enabled=True)
    assert token is not None
    assert (await program_sharing.preview(session, token)).days[0].exercises[0].reps == "7-9"
    copied_id = await program_sharing.copy_program(session, token, other.id)
    assert await program_sharing.copy_program(session, token, other.id) == copied_id != source.id
    copied = await session.get(type(source), copied_id)
    assert copied is not None and copied.owner_id == other.id
    row = copied.structure["schedule"][0]["exercises"][0]
    assert row["target"]["target_weight"] is None
    assert all(part["target_weight"] is None for part in row["set_methods"][0]["parts"])
    await program_sharing.owner_link(session, owner.id, source.id, enabled=False)
    with pytest.raises(HTTPException, match="Ссылка на программу недоступна"):
        await program_sharing.preview(session, token)
    assert await session.get(type(source), copied_id) is not None


@pytest.mark.asyncio
async def test_export_filters_owner_date_status_and_soft_delete(isolated_diary_db):  # noqa: F811
    session, owner, other, _ = isolated_diary_db
    day = date(2026, 12, 3)
    outside = date(2026, 12, 2)
    session.add_all([
        Workout(user_id=owner.id, scheduled_date=day, title="Моя тренировка", status="completed"),
        Workout(user_id=owner.id, scheduled_date=day, title="Удалённая", status="completed", is_deleted=True),
        Workout(user_id=owner.id, scheduled_date=outside, title="Раньше", status="completed"),
        Workout(user_id=owner.id, scheduled_date=day, title="Запланированная", status="planned"),
        Workout(user_id=other.id, scheduled_date=day, title="Чужая тренировка", status="completed"),
        BodyMeasurement(user_id=owner.id, date=day, weight_kg=Decimal("70.25")),
        BodyMeasurement(user_id=other.id, date=day, weight_kg=Decimal("87")),
    ])
    await session.commit()
    workouts = (await workouts_csv(session, owner, day, day)).decode("utf-8-sig")
    assert "Моя тренировка" in workouts
    assert not any(name in workouts for name in ("Удалённая", "Чужая", "Раньше", "Запланированная"))
    measurements = (await measurements_csv(session, owner, day, day)).decode("utf-8-sig")
    assert "70,25" in measurements and "87,00" not in measurements
