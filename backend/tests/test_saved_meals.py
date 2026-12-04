from __future__ import annotations

import asyncio
from datetime import date
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI, HTTPException
from sqlalchemy import select

from app.core.database import get_db
from app.deps import get_current_user
from app.models.nutrition import NutritionLog, NutritionProduct
from app.models.user import User
from app.routers.nutrition import router
from app.schemas.saved_meals import ApplySavedMeal, SaveMeal
from app.services import saved_meals
from app.services.admin_users import clear_user_data
from tests.test_telegram_link import database as database

SOURCE_DAY = date(2026, 11, 28)
TARGET_DAY = date(2026, 12, 1)


async def seed(session, owner):
    oats = NutritionProduct(name_ru="Овсянка", calories=300)
    milk = NutritionProduct(name_ru="Молоко", calories=70)
    session.add_all([oats, milk])
    await session.flush()
    logs = [
        NutritionLog(
            user_id=owner.id, date=SOURCE_DAY, meal_type="breakfast", product_id=oats.id,
            quantity_grams=50, calculated_kbj={"calories": 150},
        ),
        NutritionLog(
            user_id=owner.id, date=SOURCE_DAY, meal_type="breakfast", product_id=milk.id,
            quantity_grams=100, calculated_kbj={"calories": 60, "per_100_override": {"calories": 60}},
        ),
    ]
    session.add_all(logs)
    await session.commit()
    body = SaveMeal(
        name="  Мой завтрак  ", date=SOURCE_DAY, meal_type="breakfast", expected_owner=owner.id,
        source_log_ids=[row.id for row in logs], operation_id=uuid4(),
    )
    return body, logs, milk


def apply_request(owner, **overrides):
    return ApplySavedMeal(**{
        "expected_owner": owner.id, "operation_id": uuid4(), "date": TARGET_DAY,
        "meal_type": "lunch", "grams": [70, 125.5], **overrides,
    })


@pytest.mark.asyncio
async def test_saved_meals_http_contract_binds_the_list_and_writes_to_current_owner(database):
    session, owner, other, _ = database
    body, _, _ = await seed(session, owner)
    app = FastAPI()
    app.include_router(router)

    async def test_session():
        yield session

    app.dependency_overrides[get_db] = test_session
    app.dependency_overrides[get_current_user] = lambda: owner
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        path = "/nutrition/saved-meals"
        accepted = await client.post(path, json=body.model_dump(mode="json"))
        assert accepted.status_code == 201
        meal = accepted.json()
        assert [item["quantity_grams"] for item in meal["items"]] == [50, 100]
        assert (await client.get(path, params={"expected_owner": str(other.id)})).status_code == 409
        result = await client.get(path, params={"expected_owner": str(owner.id)})
        assert result.json() == [meal]
        applied = await client.post(f"{path}/{meal['id']}/apply", json=apply_request(owner).model_dump(mode="json"))
        assert applied.json() == {"item_count": 2}
        removed = await client.delete(f"{path}/{meal['id']}", params={"expected_owner": str(owner.id)})
        assert removed.status_code == 204


@pytest.mark.asyncio
async def test_saved_meal_reuses_snapshot_and_retries_without_duplicates(database):
    session, owner, _, factory = database
    body, source, milk = await seed(session, owner)
    meal = await saved_meals.save(session, owner, body)
    assert meal.name == "Мой завтрак"
    assert [item.name_ru for item in meal.items] == ["Овсянка", "Молоко"]
    assert (await saved_meals.save(session, owner, body)).id == meal.id
    assert [item.id for item in await saved_meals.list_for_owner(session, owner.id)] == [meal.id]

    source[1].is_deleted = True
    milk.calories = 80
    await session.commit()
    body_to_apply = apply_request(owner)

    async def apply():
        async with factory() as conn:
            return await saved_meals.apply(conn, User(id=owner.id), meal.id, body_to_apply)

    assert await asyncio.gather(apply(), apply()) == [2, 2]
    copied = list(await session.scalars(select(NutritionLog).where(NutritionLog.date == TARGET_DAY)))
    assert sorted(row.calculated_kbj["calories"] for row in copied) == [75.3, 210]
    assert all(row.user_id == owner.id and row.meal_type == "lunch" for row in copied)
    await saved_meals.delete(session, owner, meal.id, owner.id)
    assert await saved_meals.list_for_owner(session, owner.id) == []
    assert await apply() == 2
    with pytest.raises(HTTPException) as conflict:
        await saved_meals.apply(session, owner, meal.id, body_to_apply.model_copy(update={"date": SOURCE_DAY}))
    assert conflict.value.status_code == 409


@pytest.mark.asyncio
async def test_saved_meal_checks_ownership_and_rejects_an_archived_product_atomically(database):
    session, owner, other, factory = database
    body, _, milk = await seed(session, owner)
    meal = await saved_meals.save(session, owner, body)
    await saved_meals.delete(session, other, meal.id, other.id)
    assert await saved_meals.list_for_owner(session, other.id) == []
    async with factory() as conn:
        with pytest.raises(HTTPException) as forbidden:
            await saved_meals.apply(conn, other, meal.id, apply_request(other))
        assert forbidden.value.status_code == 404
    async with factory() as conn:
        with pytest.raises(HTTPException) as forbidden:
            await saved_meals.save(conn, other, body.model_copy(update={"expected_owner": other.id}))
        assert forbidden.value.status_code == 409
    milk.is_deleted = True
    await session.commit()
    async with factory() as conn:
        with pytest.raises(HTTPException) as archived:
            await saved_meals.apply(conn, owner, meal.id, apply_request(owner))
        assert archived.value.status_code == 409
    assert await session.scalar(select(NutritionLog).where(NutritionLog.date == TARGET_DAY)) is None


@pytest.mark.asyncio
async def test_clearing_nutrition_removes_templates_without_allowing_a_stale_repeat(database):
    session, owner, other, factory = database
    body, _, _ = await seed(session, owner)
    other_body, _, _ = await seed(session, other)
    meal = await saved_meals.save(session, owner, body)
    other_meal = await saved_meals.save(session, other, other_body)
    request = apply_request(owner)
    assert await saved_meals.apply(session, owner, meal.id, request) == 2

    await clear_user_data(session, owner, scope="nutrition", settings=None, notify=False)

    assert await saved_meals.list_for_owner(session, owner.id) == []
    assert [item.id for item in await saved_meals.list_for_owner(session, other.id)] == [other_meal.id]
    async with factory() as conn:
        with pytest.raises(HTTPException) as missing:
            await saved_meals.apply(conn, owner, meal.id, request)
        assert missing.value.status_code == 404
    assert await session.scalar(select(NutritionLog).where(NutritionLog.date == TARGET_DAY)) is None
