import { parseLocalDateInput } from "@/utils/energyTargets";

import { defaultMenuTarget, foods, meals, recipes, type FoodId, type MenuMeal, type Nutrients, type Recipe } from "./nutritionGuideContent";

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

export const recipeById = new Map(recipes.map((recipe) => [recipe.id, recipe]));

export function isGuideDay(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && parseLocalDateInput(value) !== null;
}

function menuIngredients(items: readonly MenuMeal[]) {
  return items.flatMap(({ recipe, portions }) => (
    recipeById.get(recipe)?.ingredients ?? []
  ).map(({ food, grams }) => ({ food, grams: grams * portions })));
}

export function menuNutrition(items: readonly MenuMeal[]) {
  return calculateMeal(menuIngredients(items).map(({ food, grams }) => ({ food: foods[food], grams })));
}

export function shoppingIngredients(days: readonly MenuMeal[][]) {
  const sums = new Map<FoodId, number>();
  for (const { food, grams } of days.flatMap(menuIngredients)) {
    sums.set(food, (sums.get(food) ?? 0) + grams);
  }
  return Array.from(sums, ([food, grams]) => ({ food, grams }))
    .sort((a, b) => foods[a.food].name.localeCompare(foods[b.food].name, "ru"));
}

export function buildNutritionWeek(target: number): MenuMeal[][] {
  const template = meals.find((meal) => meal.target === target) ?? meals.find((meal) => meal.target === defaultMenuTarget) ?? meals[0];
  const choices = template.items.map(({ recipe }) => {
    const category = recipeById.get(recipe)?.category;
    return recipes.filter((candidate) => candidate.category === category);
  });
  return Array.from({ length: 7 }, (_, index) => {
    if (index === 0) return template.items.map((item) => ({ ...item }));
    const day = template.items.map((item, slot) => ({
      ...item, recipe: choices[slot][(index + slot * 3) % choices[slot].length].id, portions: 1,
    }));
    const multiplier = template.target / menuNutrition(day).calories;
    return day.map((item) => ({ ...item, portions: Math.round(multiplier * 100) / 100 }));
  });
}

const portionsNumber = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
export const nutritionPortions = (value: number) => portionsNumber.format(value);
