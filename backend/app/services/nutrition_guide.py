"""Log a serving of a published recipe using its shared reference composition."""

from functools import lru_cache
import json
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

from fastapi import HTTPException
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.nutrition import NutritionLog, NutritionProduct, SavedMealReceipt
from app.models.user import User
from app.schemas.nutrition import LogGuideRecipe
from app.services.nutrition_service import calc_kbju
from app.services.saved_meals import nutrition_operation_hash, lock_nutrition_owner


@lru_cache(maxsize=1)
def _catalog():
    packaged = Path(__file__).with_name("nutritionCatalog.json")
    source = Path(__file__).resolve().parents[3] / "frontend/src/features/nutrition/guide/nutritionCatalog.json"
    catalog = json.loads((packaged if packaged.is_file() else source).read_text(encoding="utf-8"))
    return catalog["foods"], {recipe["id"]: recipe for recipe in catalog["recipes"]}


async def log_recipe(session: AsyncSession, user: User, recipe_id: str, body: LogGuideRecipe) -> int:
    foods, recipes = _catalog()
    recipe = recipes.get(recipe_id)
    if recipe is None:
        raise HTTPException(404, "Рецепт не найден")

    owner = await lock_nutrition_owner(session, user, body.expected_owner)
    payload = body.model_dump(mode="json", exclude={"portions"})
    payload.update(guide_recipe=recipe_id, portions=str(body.portions.normalize()))
    request_hash = nutrition_operation_hash(payload)
    receipt = await session.get(SavedMealReceipt, (owner, body.operation_id))
    if receipt is not None:
        if receipt.request_hash != request_hash:
            raise HTTPException(409, "Этот запрос уже добавил другое блюдо")
        await session.commit()
        return 1

    ingredients = recipe["ingredients"]
    weight = sum(item["grams"] for item in ingredients)
    per_100 = {
        key: sum(foods[item["food"]][key] * item["grams"] for item in ingredients) / weight
        for key in ("calories", "proteins", "fats", "carbs")
    }
    product_id = uuid5(NAMESPACE_URL, f"filfit:guide-recipe:{recipe_id}")
    await session.execute(
        insert(NutritionProduct).values(
            id=product_id, name_ru=recipe["name"], category="ready", **per_100,
        ).on_conflict_do_nothing(index_elements=[NutritionProduct.id])
    )
    product = await session.get(NutritionProduct, product_id)
    if product is None or product.is_deleted:
        raise HTTPException(409, "Блюдо временно недоступно")

    grams = weight * body.portions
    values = calc_kbju(
        calories_per_100=per_100["calories"], proteins_per_100=per_100["proteins"],
        fats_per_100=per_100["fats"], carbs_per_100=per_100["carbs"], quantity_grams=grams,
    )
    values["per_100_override"] = per_100
    session.add(NutritionLog(
        user_id=owner, date=body.date, meal_type=body.meal_type,
        product_id=product_id, quantity_grams=grams, calculated_kbj=values,
    ))
    session.add(SavedMealReceipt(
        user_id=owner, operation_id=body.operation_id, request_hash=request_hash, item_count=1,
    ))
    await session.commit()
    return 1
