from __future__ import annotations

import asyncio
from datetime import date
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import select

from app.core.database import get_db
from app.deps import get_current_user
from app.models.nutrition import NutritionLog, NutritionProduct
from app.models.user import User
from app.routers.nutrition import router
from tests.test_telegram_link import database as database


@pytest.mark.asyncio
async def test_recipe_diary_uses_catalog_values_and_records_identical_retries_once(database):
    session, owner, other, factory = database
    app = FastAPI()
    app.include_router(router)

    async def get_test_db():
        async with factory() as conn:
            yield conn

    app.dependency_overrides[get_db] = get_test_db
    app.dependency_overrides[get_current_user] = lambda: User(id=owner.id)
    payload = {
        "expected_owner": str(owner.id), "operation_id": str(uuid4()), "date": "2026-09-10",
        "meal_type": "snack", "portions": 2,
    }
    path = "/nutrition/guide/recipes/cottage-berries/log"
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.post(path, json={**payload, "expected_owner": str(other.id)})).status_code == 409
        assert (await client.post(path.replace("cottage-berries", "unknown"), json=payload)).status_code == 404
        assert (await client.post(path, json={**payload, "portions": 0})).status_code == 422
        result = await asyncio.gather(client.post(path, json=payload), client.post(path, json=payload))
        assert [response.json() for response in result] == [{"item_count": 1}, {"item_count": 1}]
        assert (await client.post(path, json={**payload, "date": "2026-09-11"})).status_code == 409

    row, product = (await session.execute(
        select(NutritionLog, NutritionProduct).join(NutritionProduct, NutritionProduct.id == NutritionLog.product_id)
    )).one()
    assert row.user_id == owner.id
    assert row.date == date(2026, 9, 10)
    assert row.meal_type == "snack"
    assert row.quantity_grams == 660
    assert row.calculated_kbj["calories"] == pytest.approx(592.2, abs=0.1)
    assert product.name_ru == "Творог с малиной и йогуртом"
