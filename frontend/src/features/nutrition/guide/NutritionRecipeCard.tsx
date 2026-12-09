import { useState } from "react";
import type { NutritionMealType } from "@/api/nutrition";

import { NutritionRecipeLog } from "./NutritionRecipeLog";
import { nutritionNumber, nutritionPortions, recipeNutrition } from "./nutritionGuide";
import { foods, type Nutrients, type Recipe } from "./nutritionGuideContent";

const photos = new Set(["cottage-berries", "banana-oats", "egg-toast", "chicken-buckwheat", "chicken-wrap", "lentils-feta"]);

export function NutritionValues({ values }: { values: Nutrients }) {
  return (
    <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
      {([
        ["Калории", values.calories, "ккал"],
        ["Белки", values.proteins, "г"],
        ["Жиры", values.fats, "г"],
        ["Углеводы", values.carbs, "г"],
        ["Клетчатка", values.fiber, "г"],
      ] as const).map(([label, amount, unit]) => (
        <div key={label} className="app-card app-card-inset min-w-0 p-2">
          <dt className="text-xs text-tg-hint">{label}</dt>
          <dd className="font-semibold tabular-nums">{amount === null ? "Нет данных" : `${nutritionNumber(amount)} ${unit}`}</dd>
        </div>
      ))}
    </dl>
  );
}

export function NutritionRecipeCard({ recipe, portions = 1, onPortionsChange, day, mealType }: {
  recipe: Recipe;
  portions?: number;
  day?: string;
  mealType?: NutritionMealType;
  onPortionsChange?: (portions: number) => void;
}) {
  const [localCount, setLocalCount] = useState(portions);
  const count = onPortionsChange ? portions : localCount;
  const totals = recipeNutrition(recipe, count);
  const choices = [...new Set([portions, localCount, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4])].sort((a, b) => a - b);
  return (
    <details className="nutrition-recipe app-card overflow-hidden">
      <summary className="nutrition-recipe-summary">
        {photos.has(recipe.id) ? (
          <img src={`/recipe-photos/${recipe.id}.webp`} alt="" loading="lazy" decoding="async" width={508} height={508}
            className="nutrition-recipe-photo" />
        ) : null}
        <span className="min-w-0 flex-1">
          <span className="block font-semibold leading-snug">{recipe.name}</span>
          <span className="mt-1 block text-xs text-tg-hint">
            {recipe.minutes} мин · {nutritionNumber(totals.calories)} ккал · {nutritionNumber(totals.proteins)} г белка
          </span>
        </span>
        <span className="nutrition-recipe-chevron text-tg-link" aria-hidden="true">⌄</span>
      </summary>
      <div className="space-y-3 border-t border-tg-hint/15 p-4">
        <label className="flex items-center gap-2 text-sm">
          Порции
          <select className="app-field w-auto" value={count}
            onChange={(event) => (onPortionsChange ?? setLocalCount)(Number(event.target.value))}>
            {choices.map((choice) => <option key={choice} value={choice}>{nutritionPortions(choice)}</option>)}
          </select>
        </label>
        <NutritionValues values={totals} />
        <h3 className="text-sm font-semibold">Ингредиенты</h3>
        <ul className="space-y-1 text-sm">
          {recipe.ingredients.map(({ food, grams }) => (
            <li key={food} className="flex justify-between gap-3">
              <span>{foods[food].name}</span><span className="shrink-0 tabular-nums">{nutritionNumber(grams * count)} г</span>
            </li>
          ))}
        </ul>
        <h3 className="text-sm font-semibold">Приготовление</h3>
        <ol className="list-decimal space-y-2 pl-5 text-sm">{recipe.steps.map((step) => <li key={step}>{step}</li>)}</ol>
        <NutritionRecipeLog recipeId={recipe.id} portions={count} initialDay={day}
          initialMeal={mealType ?? (recipe.category === "Завтрак" ? "breakfast" : recipe.category === "Перекус" ? "snack" : "lunch")} />
      </div>
    </details>
  );
}
