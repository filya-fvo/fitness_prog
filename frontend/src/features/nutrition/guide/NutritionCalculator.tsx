import { useEffect, useState } from "react";

import { fetchDailyNutrition, searchProducts, type NutritionProduct } from "@/api/nutrition";
import { DecimalInput } from "@/components/DecimalInput";
import { useUserStore } from "@/store/userStore";

import { calculateMeal, matchRecipes, resolveGuideFood } from "./nutritionGuide";
import { NutritionRecipeCard, NutritionValues } from "./NutritionRecipeCard";
import { foods, recipes, type FoodId, type Nutrients } from "./nutritionGuideContent";

type SelectedFood = Nutrients & { id: string; name: string; guideId?: FoodId; portion: number };
type Selection = { food: SelectedFood; amount: string };
const guideFoodIds = Object.keys(foods) as FoodId[];
const inputClass = "min-h-11 min-w-0 rounded-lg border border-tg-hint/30 bg-tg-bg px-3 text-base";

function fromCatalog(product: NutritionProduct, portion = 100): SelectedFood {
  const guideId = resolveGuideFood(product.name_ru);
  return { ...product, name: product.name_ru, guideId, fiber: null, portion };
}

function validAmount(amount: string) {
  const grams = Number(amount);
  return Number.isFinite(grams) && grams > 0 && grams <= 100_000;
}

function sameFood(left: SelectedFood, right: SelectedFood) {
  return left.id === right.id || (left.guideId !== undefined && left.guideId === right.guideId);
}

export function NutritionCalculator({ active, day }: { active: boolean; day?: string }) {
  const owner = useUserStore((state) => state.user?.id);
  return <Calculator key={`${owner ?? "guest"}:${day ?? "today"}`} owner={owner} active={active} day={day} />;
}

function Calculator({ owner, active, day }: { owner?: string; active: boolean; day?: string }) {
  const [selected, setSelected] = useState<Selection[]>([]);
  const [ingredient, setIngredient] = useState<FoodId | "">("");
  const [today, setToday] = useState<SelectedFood[]>([]);
  const [loadedToday, setLoadedToday] = useState(false);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<SelectedFood[]>([]);
  const [searching, setSearching] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (!active || !owner || loadedToday) return;
    let cancelled = false;
    void fetchDailyNutrition(day).then((nutrition) => {
      if (cancelled || useUserStore.getState().user?.id !== owner) return;
      const entries = Object.values(nutrition.meals).flat();
      const unique = new Map<string, SelectedFood>();
      for (const entry of entries) {
        if (entry.product) unique.set(entry.product.id, fromCatalog(entry.product, entry.quantity_grams));
      }
      setToday([...unique.values()]);
      setLoadedToday(true);
    }).catch(() => {
      // The reference ingredients remain available with no network or diary data.
    });
    return () => { cancelled = true; };
  }, [active, day, loadedToday, owner]);

  function add(food: SelectedFood) {
    setSelected((previous) => previous.some((item) => sameFood(item.food, food))
      ? previous
      : [...previous, { food, amount: String(food.portion) }]);
  }

  async function search() {
    const text = query.trim();
    if (!owner || searching || text.length < 2) return;
    setSearching(true);
    setMatches([]);
    setStatus("");
    try {
      const { items } = await searchProducts(text, { limit: 8 });
      if (useUserStore.getState().user?.id !== owner) return;
      setMatches(items.map((item) => fromCatalog(item)));
      setStatus(items.length ? "" : "В каталоге ничего не найдено");
    } catch {
      setStatus("Каталог недоступен. Можно выбрать ингредиенты рецептов.");
    } finally {
      setSearching(false);
    }
  }

  const valid = selected.filter(({ amount }) => validAmount(amount));
  const totals = calculateMeal(valid.map(({ food, amount }) => ({ food, grams: Number(amount) })));
  const pantry: Partial<Record<FoodId, number>> = {};
  for (const { food, amount } of valid) {
    if (food.guideId) pantry[food.guideId] = (pantry[food.guideId] ?? 0) + Number(amount);
  }
  const ideas = matchRecipes(recipes, pantry).slice(0, 5);

  return (
    <div className="space-y-4">
      <div className="app-card space-y-3 p-3">
        <h2 className="text-base font-semibold">Что есть под рукой</h2>
        <p className="text-xs text-tg-hint">Добавьте продукты и укажите, сколько каждого сейчас есть.</p>
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <label className="grid gap-1 text-sm">
            Ингредиент рецептов
            <select className={inputClass} value={ingredient} onChange={(event) => setIngredient(event.target.value as FoodId | "")}>
              <option value="">Выберите продукт</option>
              {guideFoodIds.map((id) => <option key={id} value={id}
                disabled={selected.some(({ food }) => food.guideId === id)}>{foods[id].name}</option>)}
            </select>
          </label>
          <button type="button" className="app-button app-secondary-action self-end" disabled={!ingredient} onClick={() => {
            if (!ingredient) return;
            add({ ...foods[ingredient], id: `guide-${ingredient}`, guideId: ingredient });
            setIngredient("");
          }}>Добавить</button>
        </div>
        {today.length ? (
          <details>
            <summary className="min-h-11 cursor-pointer py-3 text-sm text-tg-link">
              {day ? "Из дневника за выбранный день" : "Из дневника за сегодня"}
            </summary>
            <div className="flex flex-wrap gap-2 pb-2">
              {today.map((food) => <button key={food.id} type="button" className="app-button app-secondary-action text-sm"
                disabled={selected.some((item) => sameFood(item.food, food))} onClick={() => add(food)}>{food.name}</button>)}
            </div>
          </details>
        ) : null}
        {owner ? (
          <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void search(); }}>
            <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
              <label className="grid gap-1 text-sm">
                Поиск в каталоге
                <input type="search" className={inputClass} maxLength={100} value={query} disabled={searching}
                  onChange={(event) => { setQuery(event.target.value); setMatches([]); setStatus(""); }} />
              </label>
              <button type="submit" className="app-button app-secondary-action self-end" disabled={query.trim().length < 2 || searching}>
                {searching ? "Ищем…" : "Найти"}
              </button>
            </div>
            {status ? <p role="status" className="text-sm text-tg-hint">{status}</p> : null}
            <div className="flex flex-wrap gap-2">
              {matches.map((food) => <button key={food.id} type="button" className="app-button app-secondary-action text-sm"
                disabled={selected.some((item) => sameFood(item.food, food))} onClick={() => add(food)}>{food.name}</button>)}
            </div>
          </form>
        ) : null}
      </div>

      {selected.length ? (
        <>
          <div className="app-card space-y-3 p-3">
            <h2 className="text-base font-semibold">Ваш набор продуктов</h2>
            <ul className="divide-y divide-tg-hint/15">
              {selected.map(({ food, amount }) => (
                <li key={food.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="min-w-0 grow basis-32 break-words text-sm">{food.name}</span>
                  <DecimalInput aria-label={`Граммы · ${food.name}`} aria-invalid={!validAmount(amount)}
                    className={`${inputClass} w-24`} maxLength={10} value={amount}
                    onValueChange={(value) => setSelected((previous) => previous.map((item) => item.food.id === food.id ? { ...item, amount: value } : item))} />
                  <button type="button" className="min-h-11 px-2 text-sm text-tg-link" aria-label={`Убрать ${food.name}`}
                    onClick={() => setSelected((previous) => previous.filter((item) => item.food.id !== food.id))}>Убрать</button>
                </li>
              ))}
            </ul>
            {valid.length === selected.length ? <NutritionValues values={totals} /> : <p role="status" className="text-sm">Укажите вес каждого продукта больше нуля и не больше 100 000 г.</p>}
          </div>
          <div className="space-y-2">
            <h2 className="text-base font-semibold">Что приготовить</h2>
            {valid.length !== selected.length ? null : ideas.length ? ideas.map(({ recipe, missing }) => (
              <div key={recipe.id} className="space-y-1">
                <p className="text-xs text-tg-hint">{missing.length
                  ? `Не хватает: ${missing.map(({ food, grams }) => `${foods[food].name} · ${grams} г`).join(", ")}`
                  : "Все ингредиенты есть на одну порцию"}</p>
                <NutritionRecipeCard recipe={recipe} day={day} />
              </div>
            )) : <p className="text-sm text-tg-hint">Эти продукты учтены в расчёте. Добавьте ингредиент из списка рецептов, чтобы увидеть варианты блюд.</p>}
          </div>
        </>
      ) : null}
    </div>
  );
}
