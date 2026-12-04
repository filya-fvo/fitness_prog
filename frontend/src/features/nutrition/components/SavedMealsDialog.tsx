import axios from "axios";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { applySavedMeal, deleteSavedMeal, fetchSavedMeals, saveMeal, type SavedMeal, type SavedMealType } from "@/api/savedMeals";
import { DecimalInput } from "@/components/DecimalInput";
import { parseDecimalInput } from "@/components/decimalInputValue";
import { AppButton } from "@/components/ui/AppButton";
import { AppField } from "@/components/ui/AppField";
import { useModalAccessibility } from "@/hooks/useModalAccessibility";
import { confirmAction } from "@/lib/telegram";
import { fieldClass } from "@/theme/visualStyles";
import { toUserMessage } from "@/utils/errors";
import { isOnline } from "@/utils/network";

type Meal = { id: SavedMealType; label: string };
export type SavedMealsMode = { kind: "list" } | { kind: "save"; meal: Meal; logIds: string[] };

type Props = {
  mode: SavedMealsMode;
  meals: readonly Meal[];
  day: string;
  dayLabel: string;
  ownerId: string;
  onClose: () => void;
  onSaved: () => void;
  onApplied: (count: number) => void;
};

const mealErrors = new Set([
  "Приём пищи изменился. Обновите дневник после синхронизации",
  "Можно сохранить до 50 приёмов пищи",
  "Один из продуктов недоступен. Сохраните новый приём пищи",
  "Сохранённый приём пищи не найден",
  "Набор продуктов изменился. Откройте приём пищи заново",
]);

function message(error: unknown, fallback: string): string {
  const detail: unknown = axios.isAxiosError(error) ? error.response?.data?.detail : undefined;
  return typeof detail === "string" && mealErrors.has(detail) ? detail : toUserMessage(error, fallback);
}

export function SavedMealsDialog({ mode, meals, day, dayLabel, ownerId, onClose, onSaved, onApplied }: Props) {
  const [name, setName] = useState(mode.kind === "save" ? mode.meal.label : "");
  const [templates, setTemplates] = useState<SavedMeal[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [selected, setSelected] = useState<SavedMeal | null>(null);
  const [mealType, setMealType] = useState<SavedMealType>("breakfast");
  const [grams, setGrams] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const operation = useRef<{ signature: string; id: string }>();
  const close = () => { if (!pending.current) onClose(); };
  const dialogRef = useModalAccessibility(true, close);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (mode.kind !== "list") return;
    let active = true;
    setLoadError(null);
    void fetchSavedMeals(ownerId).then(
      (items) => { if (active) setTemplates(items); },
      (err: unknown) => { if (active) setLoadError(message(err, "Не удалось загрузить сохранённые приёмы пищи")); },
    );
    return () => { active = false; };
  }, [loadAttempt, mode.kind, ownerId]);

  function operationId(payload: unknown): string {
    const signature = JSON.stringify(payload);
    if (!operation.current || operation.current.signature !== signature) {
      operation.current = { signature, id: crypto.randomUUID() };
    }
    return operation.current.id;
  }

  async function run(action: () => Promise<void>, fallback: string) {
    if (pending.current) return;
    if (!isOnline()) {
      setError("Сохранённые приёмы пищи доступны онлайн");
      return;
    }
    pending.current = true;
    setBusy(true);
    setError(null);
    try { await action(); }
    catch (err) { setError(message(err, fallback)); }
    finally {
      setBusy(false);
      pending.current = false;
    }
  }

  function submitSave(event: FormEvent) {
    event.preventDefault();
    if (mode.kind !== "save") return;
    const clean = name.trim();
    if (!clean) { setError("Введите название приёма пищи"); return; }
    void run(async () => {
      await saveMeal({
        name: clean, date: day, ownerId, mealType: mode.meal.id, sourceLogIds: mode.logIds,
        operationId: operationId(clean),
      });
      onSaved();
    }, "Не удалось сохранить приём пищи");
  }

  function submitApply(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    const quantities = grams.map(parseDecimalInput);
    if (quantities.some((value, index) => value == null || value < 0.01 || value > 100_000
      || (grams[index].split(".")[1]?.length ?? 0) > 2)) {
      setError("Укажите для каждого продукта от 0,01 до 100 000 г, до двух знаков после запятой");
      return;
    }
    const amounts = quantities.map((value) => value ?? 0);
    void run(async () => {
      const count = await applySavedMeal({
        mealId: selected.id, date: day, ownerId, mealType, grams: amounts,
        operationId: operationId([selected.id, mealType, amounts]),
      });
      onApplied(count);
    }, "Не удалось добавить приём пищи");
  }

  function pick(template: SavedMeal) {
    setError(null);
    setSelected(template);
    setMealType(template.meal_type);
    setGrams(template.items.map((item) => String(item.quantity_grams)));
    titleRef.current?.focus();
  }

  function remove(template: SavedMeal) {
    void run(async () => {
      if (!await confirmAction(`Удалить «${template.name}» из сохранённых приёмов пищи?`)) return;
      await deleteSavedMeal(template.id, ownerId);
      setTemplates((items) => items?.filter((item) => item.id !== template.id) ?? null);
      titleRef.current?.focus();
    }, "Не удалось удалить сохранённый приём пищи");
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="saved-meals-title" tabIndex={-1}
        className="max-h-[calc(100dvh-1.5rem)] w-full max-w-md space-y-3 overflow-y-auto rounded-2xl bg-tg-bg p-4 shadow-xl">
        <h2 id="saved-meals-title" ref={titleRef} tabIndex={-1} className="text-base font-semibold">
          {mode.kind === "save" ? "Сохранить приём пищи" : "Сохранённые приёмы пищи"}
        </h2>
        {error ? <p role="alert" className="app-status app-status-danger text-sm">{error}</p> : null}
        {mode.kind === "save" ? (
          <form onSubmit={submitSave} className="space-y-3">
            <AppField label="Название приёма пищи" data-autofocus value={name} maxLength={80}
              disabled={busy} onChange={(event) => setName(event.target.value)} />
            <AppButton type="submit" disabled={busy} className="w-full">{busy ? "Сохраняем…" : "Сохранить"}</AppButton>
          </form>
        ) : selected ? (
          <form onSubmit={submitApply} className="space-y-3">
            <p className="break-words text-sm font-medium">{selected.name} · {dayLabel}</p>
            <label className="app-field-wrap">
              <span className="app-field-label">Приём пищи</span>
              <select className={fieldClass()} value={mealType} disabled={busy}
                onChange={(event) => setMealType(event.target.value as SavedMealType)}>
                {meals.map((meal) => <option key={meal.id} value={meal.id}>{meal.label}</option>)}
              </select>
            </label>
            <ul className="space-y-2">
              {selected.items.map((item, index) => (
                <li key={`${item.product_id}:${index}`}>
                  <label className="grid grid-cols-[minmax(0,1fr)_6rem] items-center gap-2 text-sm">
                    <span className="break-words">{item.name_ru}</span>
                    <DecimalInput aria-label={`${item.name_ru}, граммы`} className={fieldClass()} value={grams[index]}
                      disabled={busy} onValueChange={(value) => setGrams((items) => items.map((item, i) => i === index ? value : item))} />
                  </label>
                </li>
              ))}
            </ul>
            <AppButton type="submit" disabled={busy} className="w-full">{busy ? "Добавляем…" : "Добавить в дневник"}</AppButton>
            <AppButton tone="secondary" disabled={busy} className="w-full" onClick={() => {
              setSelected(null);
              setError(null);
              titleRef.current?.focus();
            }}>К сохранённым приёмам</AppButton>
          </form>
        ) : loadError ? (
          <div className="space-y-2">
            <p role="alert" className="app-status app-status-danger text-sm">{loadError}</p>
            <AppButton tone="secondary" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Повторить</AppButton>
          </div>
        ) : templates === null ? (
          <p role="status" className="text-sm text-tg-hint">Загрузка…</p>
        ) : templates.length === 0 ? (
          <p className="text-sm text-tg-hint">Откройте завтрак, обед, ужин или перекус с записями и нажмите «Сохранить набор».</p>
        ) : (
          <ul className="space-y-2">
            {templates.map((template) => (
              <li key={template.id} className="flex items-center justify-between gap-2 rounded-xl bg-tg-secondary px-2">
                <button type="button" className="min-h-11 min-w-0 flex-1 break-words py-2 text-left text-sm font-medium text-tg-link"
                  disabled={busy} onClick={() => pick(template)}>{template.name}</button>
                <button type="button" className="min-h-11 px-2 text-sm text-tg-hint" disabled={busy}
                  aria-label={`Удалить сохранённый приём: ${template.name}`} onClick={() => remove(template)}>Удалить</button>
              </li>
            ))}
          </ul>
        )}
        <AppButton tone="secondary" disabled={busy} className="w-full" onClick={close}>Закрыть</AppButton>
      </div>
    </div>
  );
}
