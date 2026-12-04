"""Access and persist private notes independently of the workout plan."""

import uuid

from sqlalchemy import delete, literal, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user_exercise_note import UserExerciseNote


async def get_note(session: AsyncSession, user_id: uuid.UUID, exercise_id: uuid.UUID) -> str:
    record = await session.get(UserExerciseNote, (user_id, exercise_id))
    return record.note if record else ""


async def save_note(session: AsyncSession, user_id: uuid.UUID, exercise_id: uuid.UUID, note: str) -> None:
    model = UserExerciseNote
    if note:
        statement = insert(model).values(user_id=user_id, exercise_id=exercise_id, note=note)
        await session.execute(statement.on_conflict_do_update(
            index_elements=[model.user_id, model.exercise_id], set_={"note": statement.excluded.note},
        ))
    else:
        await session.execute(delete(model).where(model.user_id == user_id, model.exercise_id == exercise_id))
    await session.commit()


async def merge_notes(
    session: AsyncSession, source_id: uuid.UUID, target_id: uuid.UUID, *, prefer_source: bool,
) -> None:
    model = UserExerciseNote
    columns = [model.user_id, model.exercise_id]
    source = select(literal(target_id), model.exercise_id, model.note).where(model.user_id == source_id)
    statement = insert(model).from_select([*columns, model.note], source)
    if prefer_source:
        statement = statement.on_conflict_do_update(index_elements=columns, set_={"note": statement.excluded.note})
    else:
        statement = statement.on_conflict_do_nothing(index_elements=columns)
    await session.execute(statement)
    await session.execute(delete(model).where(model.user_id == source_id))
