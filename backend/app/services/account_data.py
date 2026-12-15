"""Shared diary cleanup for account deletion and administrative resets."""

from __future__ import annotations

import uuid

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ai_conversation import AIConversation
from app.models.body_measurement import BodyMeasurement
from app.models.daily_metric import DailyMetric
from app.models.email_otp import EmailOtpCode
from app.models.nutrition import NutritionLog, SavedMeal, SavedMealReceipt
from app.models.user import User
from app.models.workout import Workout, WorkoutSet


async def delete_user_owned_rows(session: AsyncSession, user_id: uuid.UUID) -> dict[str, int]:
    """Hard-delete user-owned rows (keep catalog tables)."""
    # Keep the same owner-then-diary lock order as check-in writes and account merge.
    await session.execute(select(User.id).where(User.id == user_id).with_for_update())
    stats = await delete_workout_rows(session, user_id)
    stats.update(await delete_nutrition_rows(session, user_id))

    dr = await session.execute(delete(DailyMetric).where(DailyMetric.user_id == user_id))
    stats["daily_metrics"] = int(dr.rowcount or 0)

    dr = await session.execute(delete(BodyMeasurement).where(BodyMeasurement.user_id == user_id))
    stats["body_measurements"] = int(dr.rowcount or 0)

    dr = await session.execute(delete(AIConversation).where(AIConversation.user_id == user_id))
    stats["ai_conversations"] = int(dr.rowcount or 0)

    dr = await session.execute(delete(EmailOtpCode).where(EmailOtpCode.user_id == user_id))
    stats["email_otp_codes"] = int(dr.rowcount or 0)

    return stats


async def delete_workout_rows(session: AsyncSession, user_id: uuid.UUID) -> dict[str, int]:
    stats: dict[str, int] = {}
    workout_ids = list(
        (await session.execute(select(Workout.id).where(Workout.user_id == user_id))).scalars().all()
    )
    if workout_ids:
        result = await session.execute(
            delete(WorkoutSet).where(WorkoutSet.workout_id.in_(workout_ids))
        )
        stats["workout_sets"] = int(result.rowcount or 0)
    else:
        stats["workout_sets"] = 0
    result = await session.execute(delete(Workout).where(Workout.user_id == user_id))
    stats["workouts"] = int(result.rowcount or 0)
    return stats


async def delete_nutrition_rows(session: AsyncSession, user_id: uuid.UUID) -> dict[str, int]:
    logs = await session.execute(delete(NutritionLog).where(NutritionLog.user_id == user_id))
    await session.execute(delete(SavedMeal).where(SavedMeal.user_id == user_id))
    await session.execute(delete(SavedMealReceipt).where(SavedMealReceipt.user_id == user_id))
    return {"nutrition_logs": int(logs.rowcount or 0)}
