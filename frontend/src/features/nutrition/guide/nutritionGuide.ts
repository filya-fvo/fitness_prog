import { foods, type FoodId, type Nutrients, type Recipe } from "./nutritionGuideContent";

type MealItem = { food: Nutrients; grams: number };
type Pantry = Partial<Record<FoodId, number>>;
const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
export const nutritionNumber = (value: number) => number.format(value);

export function calculateMeal(items: readonly MealItem[]): Nutrients {
  const total: Nutrients = { calories: 0, proteins: 0, fats: 0, carbs: 0, fiber: 0 };
  for (const { food, grams } of items) {
    if (!Number.isFinite(grams) || grams <= 0) continue;
    const multiplier = grams / 100;
    total.calories += food.calories * multiplier;
    total.proteins += food.proteins * multiplier;
    total.fats += food.fats * multiplier;
    total.carbs += food.carbs * multiplier;
    total.fiber = total.fiber === null || food.fiber === null ? null : total.fiber + food.fiber * multiplier;
  }
  return total;
}

export function normalizeFoodName(value: string) {
  return value.trim().toLowerCase().replaceAll("ё", "е").replace(/\s+/g, " ");
}

const foodIds = Object.keys(foods) as FoodId[];
const foodIdByName = new Map(foodIds.map((id) => [normalizeFoodName(foods[id].name), id]));

export function resolveGuideFood(name: string): FoodId | undefined {
  return foodIdByName.get(normalizeFoodName(name));
}

export function matchRecipes(recipes: readonly Recipe[], pantry: Pantry) {
  return recipes.flatMap((recipe) => {
    const matched = recipe.ingredients.filter(({ food }) => (pantry[food] ?? 0) > 0).length;
    if (!matched) return [];
    const missing = recipe.ingredients.flatMap(({ food, grams }) => {
      const shortfall = Math.ceil(grams - (pantry[food] ?? 0));
      return shortfall > 0 ? [{ food, grams: shortfall }] : [];
    });
    return [{ recipe, missing, matched }];
  }).sort((left, right) => left.missing.length - right.missing.length || right.matched - left.matched);
}

export function recipeNutrition(recipe: Recipe, portions = 1): Nutrients {
  return calculateMeal(recipe.ingredients.map(({ food, grams }) => ({ food: foods[food], grams: grams * portions })));
}
