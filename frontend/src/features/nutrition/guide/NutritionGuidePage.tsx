import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { Header } from "@/components/layout/Header";
import { AppCard } from "@/components/ui/AppCard";
import { AppField } from "@/components/ui/AppField";

import { NutritionCalculator } from "./NutritionCalculator";
import { isGuideDay, normalizeFoodName } from "./nutritionGuide";
import { defaultMenuTarget, foods, meals, recipes } from "./nutritionGuideContent";
import { NutritionProductRanking } from "./NutritionProductRanking";
import { recipePhoto } from "./nutritionMedia";
import { NutritionRecipeCard } from "./NutritionRecipeCard";
import { NutritionMenuTargets } from "./NutritionMenuTargets";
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

const recipePageSize = 12;

function RecipeLibrary({ day }: { day?: string }) {
  const [category, setCategory] = useState("Все блюда");
  const [query, setQuery] = useState("");
  const [withPhoto, setWithPhoto] = useState(false);
  const [limit, setLimit] = useState(recipePageSize);
  const normalized = normalizeFoodName(query);
  const visible = recipes.filter((recipe) =>
    (category === "Все блюда" || recipe.category === category) &&
    (!withPhoto || recipePhoto(recipe.id)) && (
      normalizeFoodName(recipe.name).includes(normalized) ||
      recipe.ingredients.some(({ food }) => normalizeFoodName(foods[food].name).includes(normalized))
    )
  );
  return (
    <div className="space-y-3">
      <AppCard tone="indigo" className="space-y-3 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <AppField type="search" label="Поиск рецептов" value={query} maxLength={100}
            onChange={(event) => { setQuery(event.target.value); setLimit(recipePageSize); }} />
          <label className="app-field-wrap">
            <span className="app-field-label">Приём пищи</span>
            <select value={category} className="app-field min-w-0"
              onChange={(event) => { setCategory(event.target.value); setLimit(recipePageSize); }}>
              {["Все блюда", "Завтрак", "Основное блюдо", "Перекус"].map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-tg-hint" role="status">Найдено: {visible.length}</span>
          <button type="button" aria-pressed={withPhoto}
            className={`app-button px-4 text-sm ${withPhoto ? "app-gradient-action" : "app-secondary-action"}`}
            onClick={() => { setWithPhoto(!withPhoto); setLimit(recipePageSize); }}>С фото</button>
        </div>
      </AppCard>
      {visible.length ? (
        <div className="grid items-start gap-3 lg:grid-cols-2">
          {visible.slice(0, limit).map((recipe) => <NutritionRecipeCard key={recipe.id} recipe={recipe} day={day} />)}
        </div>
      ) : <p className="text-sm">Рецепты не найдены.</p>}
      {visible.length > limit ? (
        <button type="button" className="app-button app-secondary-action w-full px-4 text-sm"
          onClick={() => setLimit(limit + recipePageSize)}>Показать ещё рецепты</button>
      ) : null}
    </div>
  );
}


function DailyMenu({ menu, day }: { menu: (typeof meals)[number]; day?: string }) {
  const [items, setItems] = useState(menu.items);
  return <NutritionMenuDay items={items} day={day} onChange={setItems} />;
}


function DailyMenus({ day }: { day?: string }) {
  const [target, setTarget] = useState(defaultMenuTarget);
  return (
    <div className="space-y-3">
      <p className="text-sm text-tg-hint">Выберите пример меню на день. Замена блюда пересчитает итог.</p>
      <NutritionMenuTargets target={target} onChange={setTarget} />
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
      {active === "protein" ? <NutritionProductRanking key="protein" nutrient="proteins" /> : null}
      {active === "fiber" ? <NutritionProductRanking key="fiber" nutrient="fiber" /> : null}
      {active === "recipes" ? <RecipeLibrary day={day} /> : null}
      {active === "menus" ? <DailyMenus day={day} /> : null}
      {active === "week" ? <NutritionWeek day={day} /> : null}
      <p className="text-xs text-tg-hint">КБЖУ блюд рассчитаны по справочному составу ингредиентов и зависят от продукта и приготовления.</p>
      <Link to={day ? `/nutrition?day=${day}` : "/nutrition"} className="app-button app-secondary-action inline-flex px-4 text-sm">Открыть дневник питания →</Link>
    </section>
  );
}
