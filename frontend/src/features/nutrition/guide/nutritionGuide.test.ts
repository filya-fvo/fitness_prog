import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { buildNutritionWeek, calculateMeal, matchRecipes, menuNutrition, resolveGuideFood, shoppingIngredients } from "./nutritionGuide";
import { foods, meals, recipes } from "./nutritionGuideContent";

describe("nutrition guide", () => {
  it("ships one dedicated WebP thumbnail for every recipe", () => {
    const directory = new URL("../../../../public/recipe-photos/", import.meta.url);
    const files = readdirSync(directory).filter((file) => file.endsWith(".webp")).sort();
    expect(files).toEqual(recipes.map(({ id }) => `${id}.webp`).sort());
  });

  it("uses selected grams and preserves unknown fibre", () => {
    const total = calculateMeal([
      { food: { calories: 100, proteins: 8, fats: 2, carbs: 10, fiber: 4 }, grams: 150 },
      { food: { calories: 50, proteins: 1, fats: 0, carbs: 8, fiber: null }, grams: 50 },
    ]);
    expect(total).toEqual({ calories: 175, proteins: 12.5, fats: 3, carbs: 19, fiber: null });
  });

  it("keeps cooked and dry foods distinct and counts insufficient packages", () => {
    expect(resolveGuideFood("  овсяные хлопья  сухие  ")).toBe("oats");
    expect(resolveGuideFood("Овсянка на воде")).toBeUndefined();
    expect(resolveGuideFood("Гречка сухая")).toBeUndefined();
    const available = { cottage: 100, raspberries: 100, yogurt: 120 };
    const matches = matchRecipes(recipes, available);
    const recipe = matches.find(({ recipe }) => recipe.id === "cottage-berries");
    expect(recipe?.missing).toEqual([{ food: "cottage", grams: 50 }]);
    expect(matchRecipes(recipes, {})).toEqual([]);
  });

  it("references existing ingredients and composes days near their published energy", () => {
    expect(recipes.length).toBeGreaterThanOrEqual(50);
    expect(new Set(recipes.map((recipe) => recipe.id)).size).toBe(recipes.length);
    for (const recipe of recipes) {
      expect(recipe.steps.length).toBeGreaterThanOrEqual(3);
      for (const ingredient of recipe.ingredients) expect(foods[ingredient.food]).toBeDefined();
    }
    for (const meal of meals) {
      const portions = meal.items.flatMap(({ recipe, portions }) => {
        const found = recipes.find(({ id }) => id === recipe);
        if (!found) throw new Error(`Unknown menu recipe ${recipe}`);
        return found.ingredients.map((item) => ({ food: foods[item.food], grams: item.grams * portions }));
      });
      expect(Math.abs(calculateMeal(portions).calories - meal.target)).toBeLessThan(80);
    }
  });

  it("plans seven days near each target and aggregates the actual chosen ingredients", () => {
    const week = buildNutritionWeek(2100);
    expect(week).toHaveLength(7);
    expect(new Set(week.map((day) => day[0].recipe)).size).toBeGreaterThan(1);
    for (const day of week) expect(Math.abs(menuNutrition(day).calories - 2100)).toBeLessThan(80);
    expect(shoppingIngredients([[{ name: "Завтрак", recipe: "cottage-berries", portions: 2 }]]))
      .toContainEqual({ food: "cottage", grams: 300 });
  });
  it("includes reference fibre for at least 24 foods and preserves unknown values", () => {
    const known = Object.values(foods).filter(({ fiber }) => fiber !== null && fiber > 0);
    expect(known.length).toBeGreaterThanOrEqual(24);
    expect(foods.lavash.fiber).toBeNull();
  });
  it.each([1200, 1500])("builds a varied seven-day example around %i kcal", (target) => {
    expect(meals.some((menu) => menu.target === target)).toBe(true);
    const week = buildNutritionWeek(target);
    expect(week).toHaveLength(7);
    for (const day of week) {
      expect(new Set(day.map(({ recipe }) => recipe)).size).toBe(4);
      expect(Math.abs(menuNutrition(day).calories - target)).toBeLessThan(35);
    }
  });
});
