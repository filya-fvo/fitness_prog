import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { Header } from "@/components/layout/Header";
import { parseLocalDateInput } from "@/utils/energyTargets";

import { NutritionCalculator } from "./NutritionCalculator";
import { calculateMeal, nutritionNumber } from "./nutritionGuide";
import { fiberSource, foods, meals, recipes } from "./nutritionGuideContent";
import { NutritionRecipeCard, NutritionValues } from "./NutritionRecipeCard";

const sections = [
  { id: "calculator", label: "Что приготовить" },
  { id: "recipes", label: "Рецепты" },
  { id: "protein", label: "Белок" },
  { id: "fiber", label: "Клетчатка" },
  { id: "menus", label: "Меню на день" },
] as const;
const recipeById = new Map(recipes.map((recipe) => [recipe.id, recipe]));

function ProductRanking({ nutrient }: { nutrient: "proteins" | "fiber" }) {
  const [basis, setBasis] = useState<"100g" | "portion" | "100kcal">("100g");
  const metric = nutrient === "proteins" ? "Белок" : "Клетчатка";
  const rows = Object.values(foods).flatMap((food) => {
    const value = food[nutrient];
    if (value === null || value <= 0) return [];
    const multiplier = basis === "100g" ? 1 : basis === "portion" ? food.portion / 100 : 100 / food.calories;
    return [{ ...food, amount: value * multiplier }];
  }).sort((a, b) => b.amount - a.amount);
  return (
    <div className="app-card space-y-3 p-3">
      <label className="flex flex-wrap items-center gap-2 text-sm">
        Сравнить продукты
        <select value={basis} onChange={(event) => setBasis(event.target.value as typeof basis)}
          className="min-h-11 rounded-lg bg-tg-bg p-2 text-base">
          <option value="100g">На 100 г</option>
          <option value="portion">На примерную порцию</option>
          <option value="100kcal">На 100 ккал</option>
        </select>
      </label>
      <table className="w-full text-sm">
        <thead><tr className="text-tg-hint"><th scope="col" className="py-2 text-left">Продукт</th>
          <th scope="col" className="py-2 text-right">{metric}, г</th></tr></thead>
        <tbody className="divide-y divide-tg-hint/15">
          {rows.map(({ name, portion, amount }) => (
            <tr key={name}>
              <th scope="row" className="py-2 pr-2 text-left font-normal">{name}
                {basis === "portion" ? <span className="ml-1 text-xs text-tg-hint">· {portion} г</span> : null}
              </th>
              <td className="py-2 text-right font-semibold tabular-nums">{nutritionNumber(amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {nutrient === "fiber" ? <a href={fiberSource} target="_blank" rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center text-sm text-tg-link">Источник данных о клетчатке</a> : null}
    </div>
  );
}

function RecipeLibrary() {
  const [category, setCategory] = useState("Все блюда");
  const visible = category === "Все блюда" ? recipes : recipes.filter((recipe) => recipe.category === category);
  return (
    <div className="space-y-2">
      <label className="flex flex-wrap items-center gap-2 text-sm">
        Приём пищи
        <select value={category} onChange={(event) => setCategory(event.target.value)}
          className="min-h-11 rounded-lg bg-tg-bg p-2 text-base">
          {["Все блюда", "Завтрак", "Основное блюдо", "Перекус"].map((item) => <option key={item}>{item}</option>)}
        </select>
      </label>
      {visible.map((recipe) => <NutritionRecipeCard key={recipe.id} recipe={recipe} />)}
    </div>
  );
}

function DailyMenu({ menu }: { menu: (typeof meals)[number] }) {
  const [items, setItems] = useState(menu.items);
  function updateItem(index: number, patch: { recipe?: string; portions?: number }) {
    setItems((previous) => previous.map((entry, itemIndex) => itemIndex === index ? { ...entry, ...patch } : entry));
  }
  const total = calculateMeal(items.flatMap(({ recipe, portions }) => {
    return recipeById.get(recipe)?.ingredients.map(({ food, grams }) => ({ food: foods[food], grams: grams * portions })) ?? [];
  }));
  return (
    <div className="space-y-3">
      <NutritionValues values={total} />
      {items.map((item, index) => {
        const recipe = recipeById.get(item.recipe);
        if (!recipe) return null;
        const options = recipes.filter((candidate) => candidate.category === recipe.category);
        return (
          <div className="space-y-1" key={item.name}>
            <label className="grid gap-1 text-sm font-medium">
              {item.name}
              <select className="min-h-11 w-full rounded-lg bg-tg-bg p-2 text-base" value={item.recipe}
                onChange={(event) => updateItem(index, { recipe: event.target.value })}>
                {options.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
              </select>
            </label>
            <NutritionRecipeCard key={recipe.id} recipe={recipe} portions={item.portions}
              onPortionsChange={(portions) => updateItem(index, { portions })} />
          </div>
        );
      })}
    </div>
  );
}

function DailyMenus() {
  const [target, setTarget] = useState(meals[0].target);
  return (
    <div className="space-y-3">
      <p className="text-sm text-tg-hint">Выберите пример меню на день. Замена блюда пересчитает итог.</p>
      <div role="group" aria-label="Примеры меню" className="flex flex-wrap gap-2">
        {meals.map((menu) => (
          <button key={menu.target} type="button" className="app-button app-secondary-action px-3 text-sm"
            aria-pressed={menu.target === target} onClick={() => setTarget(menu.target)}>
            ≈ {nutritionNumber(menu.target)} ккал
          </button>
        ))}
      </div>
      {meals.filter((menu) => menu.target === target).map((menu) => <DailyMenu key={menu.target} menu={menu} />)}
    </div>
  );
}

export function NutritionGuidePage() {
  const [params, setParams] = useSearchParams();
  const active = sections.find(({ id }) => id === params.get("view"))?.id ?? "calculator";
  const requestedDay = params.get("day");
  const day = requestedDay && parseLocalDateInput(requestedDay) ? requestedDay : undefined;

  return (
    <section className="mx-auto max-w-3xl space-y-3 pb-3">
      <Header title="Питание" subtitle="Рецепты, продукты и примеры меню" fallbackTo="/help-center" />
      <nav aria-label="Питание" className="flex flex-wrap gap-2">
        {sections.map(({ id, label }) => (
          <button type="button" key={id} aria-pressed={active === id}
            className={`app-button px-3 text-sm ${active === id ? "app-gradient-action" : "app-secondary-action"}`}
            onClick={() => setParams(day ? { view: id, day } : { view: id }, { replace: true })}>{label}</button>
        ))}
      </nav>
      <div hidden={active !== "calculator"}><NutritionCalculator active={active === "calculator"} day={day} /></div>
      {active === "protein" ? <ProductRanking key="protein" nutrient="proteins" /> : null}
      {active === "fiber" ? <ProductRanking key="fiber" nutrient="fiber" /> : null}
      {active === "recipes" ? <RecipeLibrary /> : null}
      {active === "menus" ? <DailyMenus /> : null}
      <p className="text-xs text-tg-hint">КБЖУ блюд рассчитаны по справочному составу ингредиентов и зависят от продукта и приготовления.</p>
      <Link to="/nutrition" className="inline-flex min-h-11 items-center text-sm font-medium text-tg-link">Открыть дневник питания →</Link>
    </section>
  );
}
