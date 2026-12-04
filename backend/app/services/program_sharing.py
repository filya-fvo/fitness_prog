"""Share an allowlisted program template without exposing the owner's data."""

import uuid

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.exercise import Exercise
from app.models.program import Program
from app.models.user import User
from app.schemas.program import PersonalProgramCreate, PersonalProgramExercise
from app.schemas.program_share import SharedProgramDay, SharedProgramExercise, SharedProgramPreview
from app.schemas.workout_target import WeightRepsTarget
from app.services.program_service import create_personal_program


def _shared_exercise(row: dict) -> PersonalProgramExercise:
    relevant = {key: row[key] for key in PersonalProgramExercise.model_fields if key in row}
    item = PersonalProgramExercise.model_validate(relevant)
    target = item.target
    if isinstance(target, WeightRepsTarget):
        target = target.model_copy(update={"target_weight": None})
    methods = [
        method.model_copy(update={
            "parts": [part.model_copy(update={"target_weight": None}) for part in method.parts],
        })
        for method in item.set_methods
    ]
    return item.model_copy(update={"target": target, "set_methods": methods, "weight_mode": None})


def shareable_template(program: Program) -> PersonalProgramCreate:
    try:
        return PersonalProgramCreate(
            name=program.name,
            location=program.structure["location"],
            progression=program.structure["progression"],
            duration_weeks=program.duration_weeks,
            days=[
                {
                    "name": day["name"],
                    "exercises": [_shared_exercise(row) for row in day["exercises"]],
                    "groups": day.get("groups", []),
                }
                for day in program.structure["schedule"]
            ],
        )
    except (ValidationError, TypeError, KeyError) as exc:
        raise HTTPException(status_code=409, detail="Эту программу пока нельзя передать по ссылке") from exc


async def owner_link(
    session: AsyncSession, user_id: uuid.UUID, program_id: uuid.UUID, *, enabled: bool,
) -> uuid.UUID | None:
    query = select(Program).where(Program.id == program_id, Program.owner_id == user_id, Program.is_deleted.is_(False))
    program = await session.scalar(query.with_for_update())
    if program is None:
        raise HTTPException(status_code=404, detail="Программа не найдена")
    if enabled:
        shareable_template(program)
        program.share_token = program.share_token or uuid.uuid4()
    else:
        program.share_token = None
    token = program.share_token
    await session.commit()
    return token


async def _shared_program(session: AsyncSession, token: uuid.UUID, *, lock: bool = False) -> Program:
    query = select(Program).where(
        Program.share_token == token, Program.is_deleted.is_(False),
        select(User.id).where(User.id == Program.owner_id, User.is_deleted.is_(False)).exists(),
    )
    program = await session.scalar(query.with_for_update() if lock else query)
    if program is None:
        raise HTTPException(status_code=404, detail="Ссылка на программу недоступна")
    return program


async def preview(session: AsyncSession, token: uuid.UUID) -> SharedProgramPreview:
    template = shareable_template(await _shared_program(session, token))
    exercise_ids = {row.exercise_id for day in template.days for row in day.exercises}
    rows = await session.execute(select(Exercise.id, Exercise.name_ru).where(
        Exercise.id.in_(exercise_ids), Exercise.is_deleted.is_(False),
    ))
    names = {exercise_id: name for exercise_id, name in rows}
    if set(names) != exercise_ids:
        raise HTTPException(status_code=409, detail="В программе есть недоступные упражнения")
    return SharedProgramPreview(
        name=template.name, duration_weeks=template.duration_weeks,
        days=[
            SharedProgramDay(name=day.name, exercises=[
                SharedProgramExercise(name=names[row.exercise_id], sets=row.sets, reps=row.reps, rest_sec=row.rest_sec)
                for row in day.exercises
            ]) for day in template.days
        ],
    )


async def copy_program(session: AsyncSession, token: uuid.UUID, user_id: uuid.UUID) -> uuid.UUID:
    source = await _shared_program(session, token, lock=True)
    if source.owner_id == user_id:
        return source.id
    key = f"shared-{uuid.uuid5(user_id, str(source.id)).hex}"
    existing = await session.scalar(select(Program).where(Program.program_key == key, Program.owner_id == user_id))
    if existing is not None and not existing.is_deleted:
        return existing.id
    if existing is not None:
        existing.program_key = f"archived-{uuid.uuid4().hex}"
        await session.flush()
    copied = await create_personal_program(session, user_id=user_id, data=shareable_template(source), program_key=key)
    return copied.id
