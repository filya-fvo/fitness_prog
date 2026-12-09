import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { Header } from "@/components/layout/Header";
import { AppCard } from "@/components/ui/AppCard";

import { NutritionCalculator } from "./NutritionCalculator";
import { isGuideDay, normalizeFoodName, nutritionNumber } from "./nutritionGuide";
import { fiberSource, foods, meals, recipes } from "./nutritionGuideContent";
import { NutritionRecipeCard } from "./NutritionRecipeCard";
import { NutritionMenuDay } from "./NutritionMenuDay";
import { NutritionWeek } from "./NutritionWeek";

const sections = [
  { id: "calculator", label: "Что приготовить" },
  { id: "recipes", label: "Рецепты" },
  { id: "protein", label: "Белок" },
  { id: "fiber", label: "Клетчатка" },
  { id: "menus", label: "Меню на день" },
  { id: "week", label: "План на неделю" },
] as const;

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
    <div className="app-card app-card-indigo space-y-3 p-4">
      <label className="flex flex-wrap items-center gap-2 text-sm">
        Сравнить продукты
        <select value={basis} onChange={(event) => setBasis(event.target.value as typeof basis)}
          className="app-field min-w-0">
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

function RecipeLibrary({ day }: { day?: string }) {
  const [category, setCategory] = useState("Все блюда");
  const [query, setQuery] = useState("");
  const normalized = normalizeFoodName(query);
  const visible = recipes.filter((recipe) =>
    (category === "Все блюда" || recipe.category === category) && (
      normalizeFoodName(recipe.name).includes(normalized) ||
      recipe.ingredients.some(({ food }) => normalizeFoodName(foods[food].name).includes(normalized))
    )
  );
  return (
    <div className="space-y-3">
      <div className="app-card app-card-indigo grid gap-3 p-4 sm:grid-cols-2">
        <label className="app-field-wrap">
          Поиск рецептов
          <input type="search" className="app-field min-w-0" value={query} maxLength={100}
            onChange={(event) => setQuery(event.target.value)} />
        </label>
        <label className="app-field-wrap">
          Приём пищи
          <select value={category} onChange={(event) => setCategory(event.target.value)}
            className="app-field min-w-0">
            {["Все блюда", "Завтрак", "Основное блюдо", "Перекус"].map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
      </div>
      {visible.length ? visible.map((recipe) => <NutritionRecipeCard key={recipe.id} recipe={recipe} day={day} />)
        : <p role="status" className="text-sm">Рецепты не найдены.</p>}
    </div>
  );
}

function DailyMenu({ menu, day }: { menu: (typeof meals)[number]; day?: string }) {
  const [items, setItems] = useState(menu.items);
  return <NutritionMenuDay items={items} day={day} onChange={setItems} />;
}


function DailyMenus({ day }: { day?: string }) {
  const [target, setTarget] = useState(meals[0].target);
  return (
    <div className="space-y-3">
      <p className="text-sm text-tg-hint">Выберите пример меню на день. Замена блюда пересчитает итог.</p>
      <div role="group" aria-label="Примеры меню" className="flex flex-wrap gap-2">
        {meals.map((menu) => (
          <button key={menu.target} type="button" className={`app-button px-3 text-sm ${menu.target === target ? "app-gradient-action" : "app-secondary-action"}`}
            aria-pressed={menu.target === target} onClick={() => setTarget(menu.target)}>
            ≈ {nutritionNumber(menu.target)} ккал
          </button>
        ))}
      </div>
      {meals.filter((menu) => menu.target === target).map((menu) => <DailyMenu key={menu.target} menu={menu} day={day} />)}
    </div>
  );
}

export function NutritionGuidePage() {
  const [params, setParams] = useSearchParams();
  const active = sections.find(({ id }) => id === params.get("view"))?.id ?? "calculator";
  const requestedDay = params.get("day");
  const day = requestedDay && isGuideDay(requestedDay) ? requestedDay : undefined;

  return (
    <section className="space-y-4 pb-3">
      <Header title="Питание" subtitle="Рецепты, продукты и примеры меню" fallbackTo="/help-center" />
      {active === "calculator" && !day ? (
        <AppCard tone="plum" className="nutrition-guide-hero">
          <div className="nutrition-guide-hero-copy">
            <h2 className="text-xl font-bold leading-tight sm:text-2xl">Что приготовить сегодня?</h2>
            <p className="text-sm text-tg-hint">Укажите продукты, которые есть дома, или выберите готовый рецепт.</p>
            <button type="button" className="app-button app-gradient-action rounded-full px-4 text-sm"
              onClick={() => setParams({ view: "recipes" }, { replace: true })}>Открыть рецепты <span aria-hidden="true">→</span></button>
          </div>
          <img src="/recipe-photos/chicken-wrap.webp" alt="" width={508} height={508}
            className="nutrition-guide-hero-art" />
        </AppCard>
      ) : null}
      <nav aria-label="Питание" className="nutrition-guide-nav app-card app-card-inset">
        {sections.map(({ id, label }) => (
          <button type="button" key={id} aria-pressed={active === id}
            className={`app-button min-w-0 px-2 text-sm ${active === id ? "app-gradient-action" : "app-secondary-action"}`}
            onClick={() => setParams(day ? { view: id, day } : { view: id }, { replace: true })}>{label}</button>
        ))}
      </nav>
      <div hidden={active !== "calculator"}><NutritionCalculator active={active === "calculator"} day={day} /></div>
      {active === "protein" ? <ProductRanking key="protein" nutrient="proteins" /> : null}
      {active === "fiber" ? <ProductRanking key="fiber" nutrient="fiber" /> : null}
      {active === "recipes" ? <RecipeLibrary day={day} /> : null}
      {active === "menus" ? <DailyMenus day={day} /> : null}
      {active === "week" ? <NutritionWeek day={day} /> : null}
      <p className="text-xs text-tg-hint">КБЖУ блюд рассчитаны по справочному составу ингредиентов и зависят от продукта и приготовления.</p>
      <Link to={day ? `/nutrition?day=${day}` : "/nutrition"} className="app-button app-secondary-action inline-flex px-4 text-sm">Открыть дневник питания →</Link>
    </section>
  );
}
