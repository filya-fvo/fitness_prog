from __future__ import annotations

import hashlib
import json
import math
from uuid import NAMESPACE_URL, UUID, uuid5

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.nutrition import NutritionLog, NutritionProduct, SavedMeal, SavedMealReceipt
from app.models.user import User
from app.schemas.saved_meals import ApplySavedMeal, SavedMealResponse, SaveMeal
from app.services.nutrition_corrections import catalog_values
from app.services.nutrition_service import calc_kbju

MAX_SAVED_MEALS = 50


async def lock_nutrition_owner(session: AsyncSession, user: User, expected_owner: UUID) -> UUID:
    if user.id != expected_owner:
        raise HTTPException(409, "Аккаунт изменился")
    # Serialize retries with each other and use the same lock as merge and reset.
    owner = await session.scalar(
        select(User.id).where(User.id == user.id, User.is_deleted.is_(False)).with_for_update()
    )
    if owner is None:
        raise HTTPException(401, "Аккаунт недоступен")
    return owner


def nutrition_operation_hash(payload: dict) -> str:
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()


async def list_for_owner(session: AsyncSession, owner: UUID) -> list[SavedMealResponse]:
    meals = await session.scalars(
        select(SavedMeal).where(SavedMeal.user_id == owner, SavedMeal.is_deleted.is_(False))
        .order_by(SavedMeal.created_at.desc(), SavedMeal.id)
    )
    return [SavedMealResponse.model_validate(meal) for meal in meals]


async def save(session: AsyncSession, user: User, body: SaveMeal) -> SavedMealResponse:
    owner = await lock_nutrition_owner(session, user, body.expected_owner)
    meal_id = uuid5(NAMESPACE_URL, f"filfit:saved-meal:{owner}:{body.operation_id}")
    request_hash = nutrition_operation_hash(body.model_dump(mode="json"))
    existing = await session.get(SavedMeal, meal_id)
    if existing is not None:
        if existing.user_id != owner or existing.request_hash != request_hash or existing.is_deleted:
            raise HTTPException(409, "Запрос уже использован для сохранения приёма пищи")
        result = SavedMealResponse.model_validate(existing)
        await session.commit()
        return result

    meal_count = await session.scalar(select(func.count()).select_from(SavedMeal).where(
        SavedMeal.user_id == owner, SavedMeal.is_deleted.is_(False),
    ))
    if meal_count is not None and meal_count >= MAX_SAVED_MEALS:
        raise HTTPException(409, f"Можно сохранить до {MAX_SAVED_MEALS} приёмов пищи")

    rows = await session.execute(
        select(NutritionLog, NutritionProduct)
        .join(NutritionProduct, NutritionProduct.id == NutritionLog.product_id)
        .where(
            NutritionLog.id.in_(body.source_log_ids),
            NutritionLog.user_id == owner,
            NutritionLog.date == body.date,
            NutritionLog.meal_type == body.meal_type,
            NutritionLog.is_deleted.is_(False),
            NutritionProduct.is_deleted.is_(False),
        )
    )
    by_id = {log.id: (log, product) for log, product in rows}
    if len(by_id) != len(body.source_log_ids):
        raise HTTPException(409, "Приём пищи изменился. Обновите дневник после синхронизации")

    items = []
    for log_id in body.source_log_ids:
        log, product = by_id[log_id]
        values = catalog_values(product)
        overrides = (log.calculated_kbj or {}).get("per_100_override")
        if isinstance(overrides, dict):
            for key in values:
                value = overrides.get(key)
                if isinstance(value, (int, float)) and math.isfinite(value) and value >= 0:
                    values[key] = value
        items.append({
            "product_id": str(product.id), "name_ru": product.name_ru,
            "quantity_grams": float(log.quantity_grams), "per_100": values,
        })

    meal = SavedMeal(
        id=meal_id, user_id=owner, name=body.name, meal_type=body.meal_type,
        items=items, request_hash=request_hash,
    )
    session.add(meal)
    result = SavedMealResponse.model_validate(meal)
    await session.commit()
    return result


async def apply(session: AsyncSession, user: User, meal_id: UUID, body: ApplySavedMeal) -> int:
    owner = await lock_nutrition_owner(session, user, body.expected_owner)
    payload = body.model_dump(mode="json", exclude={"grams"})
    payload.update(meal_id=str(meal_id), grams=[str(grams.normalize()) for grams in body.grams])
    request_hash = nutrition_operation_hash(payload)
    receipt = await session.get(SavedMealReceipt, (owner, body.operation_id))
    if receipt is not None:
        if receipt.request_hash != request_hash:
            raise HTTPException(409, "Этот запрос уже добавил другой приём пищи")
        item_count = receipt.item_count
        await session.commit()
        return item_count

    meal = await session.scalar(select(SavedMeal).where(
        SavedMeal.id == meal_id, SavedMeal.user_id == owner, SavedMeal.is_deleted.is_(False),
    ))
    if meal is None:
        raise HTTPException(404, "Сохранённый приём пищи не найден")
    if len(meal.items) != len(body.grams):
        raise HTTPException(409, "Набор продуктов изменился. Откройте приём пищи заново")

    product_ids = [UUID(item["product_id"]) for item in meal.items]
    available = set(await session.scalars(select(NutritionProduct.id).where(
        NutritionProduct.id.in_(product_ids), NutritionProduct.is_deleted.is_(False),
    )))
    if any(product_id not in available for product_id in product_ids):
        raise HTTPException(409, "Один из продуктов недоступен. Сохраните новый приём пищи")

    for item, product_id, grams in zip(meal.items, product_ids, body.grams, strict=True):
        values = item["per_100"]
        kbju = calc_kbju(
            calories_per_100=values["calories"], proteins_per_100=values["proteins"],
            fats_per_100=values["fats"], carbs_per_100=values["carbs"], quantity_grams=grams,
        )
        kbju["per_100_override"] = values
        session.add(NutritionLog(
            user_id=owner, date=body.date, meal_type=body.meal_type,
            product_id=product_id, quantity_grams=grams, calculated_kbj=kbju,
        ))

    item_count = len(meal.items)
    session.add(SavedMealReceipt(
        user_id=owner, operation_id=body.operation_id,
        request_hash=request_hash, item_count=item_count,
    ))
    await session.commit()
    return item_count


async def delete(session: AsyncSession, user: User, meal_id: UUID, expected_owner: UUID) -> None:
    owner = await lock_nutrition_owner(session, user, expected_owner)
    meal = await session.scalar(select(SavedMeal).where(
        SavedMeal.id == meal_id, SavedMeal.user_id == owner, SavedMeal.is_deleted.is_(False),
    ))
    if meal is not None:
        meal.is_deleted = True
    await session.commit()
