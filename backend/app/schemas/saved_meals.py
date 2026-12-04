from __future__ import annotations

from datetime import date as Date
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints

from app.schemas.nutrition import MealType

MAX_MEAL_ITEMS = 30
MealGrams = Annotated[Decimal, Field(ge=Decimal("0.01"), le=100_000, decimal_places=2)]


class MealOperation(BaseModel):
    expected_owner: UUID
    operation_id: UUID
    date: Date
    meal_type: MealType


class SaveMeal(MealOperation):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    source_log_ids: list[UUID] = Field(min_length=1, max_length=MAX_MEAL_ITEMS)


class ApplySavedMeal(MealOperation):
    grams: list[MealGrams] = Field(min_length=1, max_length=MAX_MEAL_ITEMS)


class SavedMealItem(BaseModel):
    product_id: UUID
    name_ru: str
    quantity_grams: float


class SavedMealResponse(BaseModel):
    id: UUID
    name: str
    meal_type: MealType
    items: list[SavedMealItem]

    model_config = {"from_attributes": True}


class ApplySavedMealResponse(BaseModel):
    item_count: int
