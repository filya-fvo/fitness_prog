import { useState } from "react";
import { z } from "zod";

import { useUserStore } from "@/store/userStore";
import { parseLocalDateInput } from "@/utils/energyTargets";
import { localDateKey } from "@/utils/loadProgression";

import { buildNutritionWeek, isGuideDay, nutritionNumber, recipeById, shoppingIngredients } from "./nutritionGuide";
import { foods, meals, type MenuMeal } from "./nutritionGuideContent";
import { NutritionMenuDay } from "./NutritionMenuDay";

const savedWeek = z.object({
  start: z.string().refine(isGuideDay),
  days: z.array(z.array(z.object({
    name: z.string(),
    recipe: z.string().refine((id) => recipeById.has(id)),
    portions: z.number().min(0.05).max(8),
  })).length(4)).length(7),
});

const shortDate = new Intl.DateTimeFormat("ru-RU", { weekday: "short", day: "numeric", month: "short" });

function dateAt(start: string, index: number) {
  const date = parseLocalDateInput(start) ?? new Date();
  date.setDate(date.getDate() + index);
  return date;
}

function readWeek(key: string) {
  try {
    return savedWeek.parse(JSON.parse(localStorage.getItem(key) ?? "null"));
  } catch {
    return undefined;
  }
}

function WeekEditor({ target, storageKey, initialDay }: { target: number; storageKey: string; initialDay?: string }) {
  const [plan, setPlan] = useState(() => readWeek(storageKey) ?? {
    start: initialDay ?? localDateKey(),
    days: buildNutritionWeek(target),
  });
  const [selected, setSelected] = useState(0);
  const [storageFailed, setStorageFailed] = useState(false);
  const ingredients = shoppingIngredients(plan.days);
  function save(next: typeof plan) {
    setPlan(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setStorageFailed(false);
    } catch {
      setStorageFailed(true);
    }
  }

  return (
    <div className="space-y-3">
      <label className="grid gap-1 text-sm sm:w-fit">Начало недели
        <input type="date" className="app-field min-w-0" value={plan.start}
          onChange={(event) => {
            if (isGuideDay(event.target.value)) save({ ...plan, start: event.target.value });
          }} />
      </label>
      <div role="group" aria-label="Дни плана" className="flex flex-wrap gap-2">
        {plan.days.map((_, index) => (
          <button key={index} type="button" aria-pressed={selected === index} onClick={() => setSelected(index)}
            className={`app-button px-3 text-sm ${selected === index ? "app-gradient-action" : "app-secondary-action"}`}>
            {shortDate.format(dateAt(plan.start, index))}
          </button>
        ))}
      </div>
      {storageFailed ? <p role="status" className="text-sm">Устройство не сохранило изменения плана.</p> : null}
      <NutritionMenuDay items={plan.days[selected]} day={localDateKey(dateAt(plan.start, selected))}
        onChange={(items: MenuMeal[]) => save({
          ...plan, days: plan.days.map((day, index) => index === selected ? items : day),
        })} />
      <details className="app-card px-3">
        <summary className="min-h-11 cursor-pointer py-3 font-semibold">Список покупок на неделю</summary>
        <p className="pb-2 text-xs text-tg-hint">Вес указан в том виде, в котором продукт используется в рецепте. Для готовых круп и мяса это вес после приготовления.</p>
        <ul aria-label="Ингредиенты на неделю" className="divide-y divide-tg-hint/15 pb-2 text-sm">
          {ingredients.map(({ food, grams }) => (
            <li key={food} className="flex justify-between gap-3 py-2">
              <span>{foods[food].name}</span><span className="shrink-0">{nutritionNumber(grams)} г</span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

export function NutritionWeek({ day }: { day?: string }) {
  const owner = useUserStore((state) => state.user?.id);
  const preference = `filfit.nutrition-week.v1:${owner ?? "guest"}`;
  return <WeekTargets key={preference} preference={preference} day={day} />;
}

function WeekTargets({ preference, day }: { preference: string; day?: string }) {
  const [target, setTarget] = useState(() => {
    try {
      const previous = Number(localStorage.getItem(preference));
      if (meals.some((meal) => meal.target === previous)) return previous;
    } catch {
      // The planner remains usable when storage is disabled.
    }
    return meals[0].target;
  });
  const storageKey = `${preference}:${target}`;
  return (
    <div className="space-y-3">
      <p className="text-sm text-tg-hint">Пример меню на семь дней. Изменения плана сохраняются на этом устройстве.</p>
      <div role="group" aria-label="Калорийность плана" className="flex flex-wrap gap-2">
        {meals.map((meal) => (
          <button key={meal.target} type="button" aria-pressed={target === meal.target}
            className={`app-button px-3 text-sm ${target === meal.target ? "app-gradient-action" : "app-secondary-action"}`} onClick={() => {
              setTarget(meal.target);
              try { localStorage.setItem(preference, String(meal.target)); } catch {
                // Memory state still applies for the current page.
              }
            }}>
            ≈ {nutritionNumber(meal.target)} ккал в день
          </button>
        ))}
      </div>
      <WeekEditor key={storageKey} target={target} storageKey={storageKey} initialDay={day} />
    </div>
  );
}
