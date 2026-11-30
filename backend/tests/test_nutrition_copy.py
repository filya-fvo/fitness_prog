from __future__ import annotations

import asyncio
from datetime import date

import pytest
from fastapi import HTTPException
from sqlalchemy import select, text

from app.models.nutrition import NutritionLog, NutritionProduct
from app.models.user import User
from app.routers.nutrition import copy_previous_day
from app.schemas.nutrition import CopyNutritionDayRequest
from app.services.admin_users import clear_user_data
from app.services.nutrition_service import delete_log
from tests.test_telegram_link import database as database

SOURCE_DATE = date(2026, 11, 28)
TARGET_DATE = date(2026, 11, 29)


async def seed_logs(session, owner: User, other: User):
    product = NutritionProduct(name_ru="Тестовый продукт")
    session.add(product)
    await session.flush()
    rows = [
        NutritionLog(
            user_id=identity.id, date=SOURCE_DATE, meal_type=meal, product_id=product.id,
            quantity_grams=120, calculated_kbj={"calories": calories, "per_100_override": {"calories": 55}},
        )
        for identity, meal, calories in (
            (owner, "breakfast", 66), (owner, "lunch", 70), (other, "snack", 80),
        )
    ]
    session.add_all(rows)
    await session.commit()
    return rows


@pytest.mark.asyncio
async def test_concurrent_copy_and_lost_response_do_not_duplicate_or_restore_rows(database):
    session, owner, other, factory = database
    first, second, _ = await seed_logs(session, owner, other)
    owner_id = owner.id
    body = CopyNutritionDayRequest(date=TARGET_DATE, expected_owner=owner_id, source_log_ids=[first.id, second.id])

    async def copy():
        async with factory() as isolated:
            return (await copy_previous_day(body, isolated, User(id=owner_id))).copied_source_ids

    results = await asyncio.gather(copy(), copy())
    assert sorted(len(ids) for ids in results) == [0, 2]
    assert await copy() == []

    copied = list(await session.scalars(
        select(NutritionLog).where(NutritionLog.date == TARGET_DATE).order_by(NutritionLog.meal_type)
    ))
    assert [row.calculated_kbj for row in copied] == [first.calculated_kbj, second.calculated_kbj]
    assert all(row.user_id == owner_id and row.quantity_grams == 120 for row in copied)

    await delete_log(session, owner, first.id)
    await delete_log(session, owner, copied[0].id)
    assert await copy() == []
    remaining = list(await session.scalars(select(NutritionLog).where(
        NutritionLog.date == TARGET_DATE, NutritionLog.is_deleted.is_(False),
    )))
    assert [row.id for row in remaining] == [copied[1].id]


@pytest.mark.asyncio
async def test_copy_refuses_wrong_owner_or_source_without_inserting_a_prefix(database):
    session, owner, other, factory = database
    valid, _, foreign = await seed_logs(session, owner, other)
    valid_id, foreign_id, owner_id, other_id = valid.id, foreign.id, owner.id, other.id
    for body in (
        CopyNutritionDayRequest(date=TARGET_DATE, expected_owner=owner_id, source_log_ids=[valid_id, foreign_id]),
        CopyNutritionDayRequest(date=TARGET_DATE, expected_owner=other_id, source_log_ids=[valid_id]),
        CopyNutritionDayRequest(date=SOURCE_DATE, expected_owner=owner_id, source_log_ids=[valid_id]),
    ):
        async with factory() as isolated:
            with pytest.raises(HTTPException) as exc:
                await copy_previous_day(body, isolated, User(id=owner_id))
            assert exc.value.status_code == 409
    rows = list(await session.scalars(select(NutritionLog).where(NutritionLog.date == TARGET_DATE)))
    assert rows == []


@pytest.mark.asyncio
async def test_copy_rejects_an_archived_product_before_creating_entries(database):
    session, owner, other, _ = database
    original, _, _ = await seed_logs(session, owner, other)
    product = await session.get(NutritionProduct, original.product_id)
    product.is_deleted = True
    await session.commit()

    body = CopyNutritionDayRequest(date=TARGET_DATE, expected_owner=owner.id, source_log_ids=[original.id])
    with pytest.raises(HTTPException) as exc:
        await copy_previous_day(body, session, owner)
    assert exc.value.status_code == 409
    assert await session.scalar(select(NutritionLog).where(NutritionLog.date == TARGET_DATE)) is None


@pytest.mark.asyncio
async def test_admin_clear_waits_for_copy_before_deleting_nutrition(database, monkeypatch):
    observer, owner, other, factory = database
    first, _, _ = await seed_logs(observer, owner, other)
    owner_id = owner.id
    body = CopyNutritionDayRequest(date=TARGET_DATE, expected_owner=owner_id, source_log_ids=[first.id])
    async with factory() as copying, factory() as clearing:
        copy_pid = await copying.scalar(text("SELECT pg_backend_pid()"))
        clear_pid = await clearing.scalar(text("SELECT pg_backend_pid()"))
        loaded_user = await clearing.get(User, owner_id)
        copied = asyncio.Event()
        finish = asyncio.Event()
        commit = copying.commit

        async def hold_commit():
            await copying.flush()
            copied.set()
            await finish.wait()
            await commit()

        monkeypatch.setattr(copying, "commit", hold_commit)
        pending = [asyncio.create_task(copy_previous_day(body, copying, User(id=owner_id)))]
        try:
            await asyncio.wait_for(copied.wait(), timeout=5)
            pending.append(asyncio.create_task(clear_user_data(
                clearing, loaded_user, scope="nutrition", settings=None, notify=False,
            )))
            async with asyncio.timeout(5):
                while copy_pid not in await observer.scalar(text("SELECT pg_blocking_pids(:pid)"), {"pid": clear_pid}):
                    await asyncio.sleep(0.01)
        finally:
            finish.set()
            outcomes = await asyncio.gather(*pending, return_exceptions=True)

    assert len(outcomes) == 2 and not any(isinstance(result, BaseException) for result in outcomes), outcomes
    remaining = list(await observer.scalars(select(NutritionLog).where(NutritionLog.user_id == owner_id)))
    assert remaining == []
