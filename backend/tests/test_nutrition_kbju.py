from datetime import date
from decimal import Decimal
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest

from app.models.nutrition import NutritionLog
from app.models.user import User
from app.schemas.nutrition import NutritionLogUpdate
from app.services.nutrition_service import calc_kbju, range_daily_totals


def test_calc_kbju_per_portion():
    result = calc_kbju(
        calories_per_100=100,
        proteins_per_100=10,
        fats_per_100=5,
        carbs_per_100=20,
        quantity_grams=Decimal("150"),
    )
    assert result["calories"] == 150.0
    assert result["proteins"] == 15.0
    assert result["fats"] == 7.5
    assert result["carbs"] == 30.0


def test_nutrition_log_update_schema_partial():
    body = NutritionLogUpdate(quantity_grams=Decimal("80"))
    assert body.quantity_grams == Decimal("80")
    assert body.meal_type is None
    body2 = NutritionLogUpdate(meal_type="lunch")
    assert body2.meal_type == "lunch"


@pytest.mark.asyncio
async def test_range_distinguishes_a_zero_calorie_log_from_no_logs():
    day_with_log = date(2026, 12, 1)
    empty_day = date(2026, 12, 2)
    user = User(id=uuid4())
    zero_calorie_log = NutritionLog(
        user_id=user.id, date=day_with_log, calculated_kbj={"calories": 0}
    )
    result = Mock()
    result.all.return_value = [zero_calorie_log]
    session = AsyncMock()
    session.scalars.return_value = result

    days = await range_daily_totals(session, user, start=day_with_log, end=empty_day)

    assert [day["calories"] for day in days] == [0, 0]
    assert [day["has_logs"] for day in days] == [True, False]
