"""Persistence helpers for daily wellbeing metrics."""

from __future__ import annotations

from datetime import date

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.daily_metric import DailyMetric
from app.models.user import User
from app.schemas.daily_metrics import DailyMetricUpdate

METRIC_FIELDS = ("sleep_minutes", "steps", "active_minutes", "cycle_readiness")


async def get_for_day(
    session: AsyncSession,
    user: User,
    day: date,
) -> DailyMetric | None:
    return await session.scalar(
        select(DailyMetric).where(
            DailyMetric.user_id == user.id,
            DailyMetric.date == day,
            DailyMetric.is_deleted.is_(False),
        )
    )


async def save_for_day(
    session: AsyncSession,
    user: User,
    day: date,
    body: DailyMetricUpdate,
) -> DailyMetric:
    # The user row exists even for the first check-in, and account merge locks it too.
    owner_id = await session.scalar(
        select(User.id)
        .where(User.id == user.id, User.is_deleted.is_(False))
        .with_for_update()
    )
    if owner_id is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Аккаунт недоступен")

    row = await session.scalar(
        select(DailyMetric)
        .where(DailyMetric.user_id == owner_id, DailyMetric.date == day)
        .execution_options(populate_existing=True)
    )
    if row is None:
        row = DailyMetric(user_id=owner_id, date=day, sources={})
        session.add(row)

    sources = {} if row.is_deleted else dict(row.sources or {})
    if row.is_deleted:
        for field in METRIC_FIELDS:
            setattr(row, field, None)
    for field in METRIC_FIELDS:
        if field not in body.model_fields_set:
            continue
        setattr(row, field, getattr(body, field))
        if getattr(body, field) is None:
            sources.pop(field, None)
        else:
            sources[field] = "manual"
    row.sources = sources
    row.is_deleted = False
    await session.flush()
    await session.refresh(row)
    await session.commit()
    return row


async def list_range(
    session: AsyncSession,
    user: User,
    start: date,
    end: date,
) -> list[DailyMetric]:
    rows = await session.scalars(
        select(DailyMetric)
        .where(
            DailyMetric.user_id == user.id,
            DailyMetric.date >= start,
            DailyMetric.date <= end,
            DailyMetric.is_deleted.is_(False),
        )
        .order_by(DailyMetric.date.asc())
    )
    return list(rows)
