"""Export the authenticated user's diary as spreadsheet-friendly CSV."""

import csv
import io
from collections.abc import Iterable
from datetime import date
from decimal import Decimal

from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.body_measurement import BodyMeasurement
from app.models.exercise import Exercise
from app.models.user import User
from app.models.workout import Workout, WorkoutSet
from app.models.workout_set_part import WorkoutSetPart
from app.schemas.body_measurements import MEASUREMENT_FIELDS

MEASUREMENT_LABELS = (
    "Вес, кг", "Шея, см", "Плечи, см", "Грудь, см", "Талия, см", "Бёдра, см",
    "Бицепс, см", "Бедро, см", "Икра, см",
)


def _csv_cell(value: object) -> object:
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    if isinstance(value, Decimal):
        return format(value, "f").replace(".", ",")
    return value


def encode_csv(headers: tuple[str, ...], rows: Iterable[Iterable[object]]) -> bytes:
    output = io.StringIO(newline="")
    writer = csv.writer(output, delimiter=";")
    writer.writerow(headers)
    writer.writerows(map(_csv_cell, row) for row in rows)
    return output.getvalue().encode("utf-8-sig")


async def measurements_csv(session: AsyncSession, user: User, start: date, end: date) -> bytes:
    model = BodyMeasurement
    rows = await session.execute(
        select(model.date, *(getattr(model, field) for field in MEASUREMENT_FIELDS), model.note)
        .where(model.user_id == user.id, model.is_deleted.is_(False), model.date.between(start, end))
        .order_by(model.date)
    )
    return encode_csv(("Дата", *MEASUREMENT_LABELS, "Заметка"), rows)


async def workouts_csv(session: AsyncSession, user: User, start: date, end: date) -> bytes:
    rows = await session.execute(
        select(
            Workout.id, Workout.scheduled_date, Workout.completed_at, Workout.title, Workout.duration_sec,
            Workout.rpe, Workout.ai_notes, Exercise.name_ru, WorkoutSet.set_number, WorkoutSet.is_completed,
            WorkoutSet.is_skipped, WorkoutSet.reps, WorkoutSet.weight, WorkoutSet.weight_mode,
            WorkoutSet.duration_sec, WorkoutSet.note, WorkoutSetPart.ordinal, WorkoutSetPart.status,
            WorkoutSetPart.reps, WorkoutSetPart.weight, WorkoutSetPart.duration_sec,
        )
        .select_from(Workout)
        .outerjoin(WorkoutSet, and_(WorkoutSet.workout_id == Workout.id, WorkoutSet.is_deleted.is_(False)))
        .outerjoin(Exercise, Exercise.id == WorkoutSet.exercise_id)
        .outerjoin(WorkoutSetPart, and_(
            WorkoutSetPart.workout_set_id == WorkoutSet.id, WorkoutSetPart.is_deleted.is_(False)
        ))
        .where(
            Workout.user_id == user.id, Workout.is_deleted.is_(False), Workout.status == "completed",
            Workout.scheduled_date.between(start, end),
        )
        .order_by(Workout.scheduled_date, Workout.completed_at, Workout.id, WorkoutSet.id, WorkoutSetPart.ordinal)
    )
    return encode_csv((
        "Тренировка ID", "Дата по календарю", "Время завершения", "Название", "Длительность, с",
        "Тяжесть", "Заметка тренировки", "Упражнение", "Подход", "Выполнен", "Пропущен",
        "Повторы", "Вес, кг", "Учёт веса", "Время подхода, с", "Заметка подхода",
        "Часть подхода", "Статус части", "Повторы части", "Вес части, кг", "Время части, с",
    ), rows)
