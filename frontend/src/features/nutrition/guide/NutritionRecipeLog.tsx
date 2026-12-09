import { useId, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { logGuideRecipe, type NutritionMealType } from "@/api/nutrition";
import { useUserStore } from "@/store/userStore";
import { toUserMessage } from "@/utils/errors";
import { localDateKey } from "@/utils/loadProgression";

import { isGuideDay, nutritionPortions } from "./nutritionGuide";

const mealOptions = {
  breakfast: "Завтрак", lunch: "Обед", dinner: "Ужин", snack: "Перекус",
} as const satisfies Record<NutritionMealType, string>;

export function NutritionRecipeLog(props: {
  recipeId: string; portions: number; initialDay?: string; initialMeal: NutritionMealType;
}) {
  const owner = useUserStore((state) => state.user?.id);
  if (!owner) return null;
  return <RecipeLogForm key={`${owner}:${props.initialDay}:${props.initialMeal}`} {...props} owner={owner} />;
}

function RecipeLogForm({ recipeId, portions, initialDay, initialMeal, owner }: {
  recipeId: string; portions: number; initialDay?: string; initialMeal: NutritionMealType; owner: string;
}) {
  const inputId = useId();
  const [day, setDay] = useState(initialDay ?? localDateKey());
  const [meal, setMeal] = useState(initialMeal);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const signature = JSON.stringify([day, meal, portions]);
  const [savedSignature, setSavedSignature] = useState("");
  const operation = useRef<{ id: string; signature: string }>();
  const inFlight = useRef(false);

  async function submit() {
    if (inFlight.current || savedSignature === signature || !isGuideDay(day)) return;
    if (useUserStore.getState().user?.id !== owner) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      if (operation.current?.signature !== signature) operation.current = { id: crypto.randomUUID(), signature };
      await logGuideRecipe({ recipeId, portions, day, meal, owner, operationId: operation.current.id });
      setSavedSignature(signature);
    } catch (failure) {
      setError(toUserMessage(failure));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <details className="rounded-lg border border-tg-hint/20 px-3">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-tg-link">В дневник</summary>
      <form className="space-y-2 pb-3" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <div className="grid gap-2 sm:grid-cols-2">
          <label htmlFor={inputId} className="grid gap-1 text-sm">Дата записи
            <input id={inputId} type="date" disabled={busy} required value={day}
              className="min-h-11 w-full rounded-lg bg-tg-bg p-2 text-base" onChange={(event) => setDay(event.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">Приём пищи для записи
            <select value={meal} disabled={busy} className="min-h-11 w-full rounded-lg bg-tg-bg p-2 text-base"
              onChange={(event) => setMeal(event.target.value as NutritionMealType)}>
              {Object.entries(mealOptions).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
        </div>
        <p className="text-sm text-tg-hint">Порции для записи · {nutritionPortions(portions)}</p>
        <button type="submit" className="app-button app-gradient-action px-3 text-sm"
          disabled={busy || signature === savedSignature}>{busy ? "Записываем…" : "Записать блюдо"}</button>
        {signature === savedSignature ? <div className="space-x-2 text-sm">
          <span role="status">Блюдо добавлено</span>
          <Link className="inline-flex min-h-11 items-center text-tg-link" to={`/nutrition?day=${day}`}>Перейти к записи</Link>
        </div> : null}
        {error ? <p role="alert" className="text-sm">{error}</p> : null}
      </form>
    </details>
  );
}
