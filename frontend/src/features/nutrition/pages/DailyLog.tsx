/**
 * Daily nutrition diary — TZ §5 tracker.
 */
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { parseLocalDateInput } from "@/utils/energyTargets";
import { QueryClient } from "@tanstack/react-query";

import { getStoredToken } from "@/api/client";
import type { ReadPolicy } from "@/api/readPolicy";
import {
  addNutritionLog,
  copyPreviousNutritionDay,
  createNutritionProduct,
  deleteNutritionLog,
  fetchDailyNutrition,
  fetchProductCategories,
  fetchProduct,
  lookupBarcode,
  previewKbju,
  recognizeNutritionLabel,
  searchProducts,
  updateNutritionLog,
  type DailyNutrition,
  type NutritionLog,
  type NutritionLabelRecognition,
  type NutritionProduct,
} from "@/api/nutrition";
import { Header } from "@/components/layout/Header";
import { AppButton } from "@/components/ui/AppButton";
import { AppCard } from "@/components/ui/AppCard";
import { AppField } from "@/components/ui/AppField";
import { MealNutritionSummary } from "@/features/nutrition/components/MealNutritionSummary";
import { NutritionSummaryCard } from "@/features/nutrition/components/NutritionSummaryCard";
import { SavedMealsDialog, type SavedMealsMode } from "@/features/nutrition/components/SavedMealsDialog";
import { DecimalInput } from "@/components/DecimalInput";
import { parseDecimalInput } from "@/components/decimalInputValue";
import { NutritionLabelCameraModal } from "@/features/nutrition/components/NutritionLabelCameraModal";
import { prepareNutritionLabelImage } from "@/features/nutrition/utils/labelImage";
import { useModalAccessibility } from "@/hooks/useModalAccessibility";
import { trackEvent } from "@/lib/analytics";
import { confirmAction } from "@/lib/telegram";
import { toast } from "@/store/toastStore";
import { useUserStore } from "@/store/userStore";
import { applySavedNutritionLog, sumMealNutrition } from "@/utils/nutritionMealTotals";
import { isOnline } from "@/utils/network";
import { toUserMessage } from "@/utils/errors";
import { MEAL_TEMPLATES } from "@/utils/mealTemplates";
import {
  loadFavoriteProducts,
  loadRecentProducts,
  productFromQuick,
  rememberRecentProduct,
  toggleFavoriteProduct,
  yesterdayEntries,
  type QuickProduct,
} from "@/utils/nutritionQuick";

const BarcodeScannerModal = lazy(() =>
  import("@/features/nutrition/components/BarcodeScannerModal").then((module) => ({
    default: module.BarcodeScannerModal,
  })),
);

const MEALS = [
  { id: "breakfast", label: "Завтрак" },
  { id: "lunch", label: "Обед" },
  { id: "dinner", label: "Ужин" },
  { id: "snack", label: "Перекус" },
] as const;

const CATEGORY_LABELS: Record<string, string> = {
  meat: "Мясо",
  fish: "Рыба",
  eggs: "Яйца",
  dairy: "Молочка",
  grains: "Крупы",
  veg: "Овощи",
  fruit: "Фрукты",
  bakery: "Выпечка",
  legumes: "Бобовые",
  oils: "Масла",
  sauces: "Соусы",
  nuts: "Орехи",
  sweets: "Сладости",
  drinks: "Напитки",
  ready: "Готовое",
  supplements: "Спортпит",
  custom: "Пользовательские",
  barcode: "По штрихкоду",
};

type MealId = (typeof MEALS)[number]["id"];
type Per100Field = "calories" | "proteins" | "fats" | "carbs";
const PER_100_FIELDS: Array<{ key: Per100Field; label: string; max: number }> = [
  { key: "calories", label: "Ккал на 100 г", max: 1200 },
  { key: "proteins", label: "Белки на 100 г", max: 100 },
  { key: "fats", label: "Жиры на 100 г", max: 100 },
  { key: "carbs", label: "Углеводы на 100 г", max: 100 },
];

function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dayNum = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dayNum}`;
}

function shiftISODate(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + deltaDays);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function formatDayLabel(iso: string): string {
  const today = todayISO();
  if (iso === today) return "сегодня";
  if (iso === shiftISODate(today, -1)) return "вчера";
  if (iso === shiftISODate(today, 1)) return "завтра";
  const [, m, d] = iso.split("-");
  return `${d}.${m}`;
}

function categoryLabel(cat: string | null | undefined): string {
  if (!cat) return "Прочее";
  return CATEGORY_LABELS[cat] ?? cat;
}

export function DailyLog() {
  const productSearchId = useId();
  useEffect(() => {
    trackEvent("nutrition_opened", { source: "navigation" });
  }, []);

  const [params] = useSearchParams();
  const [day, setDay] = useState(() => {
    const requested = params.get("day") ?? "";
    return /^\d{4}-\d{2}-\d{2}$/.test(requested) && parseLocalDateInput(requested) ? requested : todayISO();
  });
  const ownerId = useUserStore((state) => state.user?.id);
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 60_000 } } }));
  const [catalogRevision, setCatalogRevision] = useState(0);
  const scope = useMemo(() => ({ day, ownerId, path: window.location.pathname }), [day, ownerId]);
  const activeScope = useRef<typeof scope | null>(scope);
  activeScope.current = scope;
  const isCurrentScope = useCallback(() => activeScope.current === scope
    && window.location.pathname === scope.path
    && useUserStore.getState().user?.id === scope.ownerId, [scope]);
  const readSequence = useRef(0);
  const invalidateReads = useCallback(() => { ++readSequence.current; }, []);
  function resetProductSearch() {
    queryClient.removeQueries({ queryKey: ["nutrition-products", ownerId] });
    if (activeScope.current && activeScope.current.ownerId === ownerId && useUserStore.getState().user?.id === ownerId) {
      setCatalogRevision((revision) => revision + 1);
    }
  }
  useEffect(() => () => queryClient.clear(), [queryClient]);
  const [data, setData] = useState<DailyNutrition | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savedMealsMode, setSavedMealsMode] = useState<SavedMealsMode | null>(null);

  const [mealType, setMealType] = useState<MealId>("breakfast");
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<NutritionProduct[]>([]);
  const [catalog, setCatalog] = useState<NutritionProduct[]>([]);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [category, setCategory] = useState("");
  const [selected, setSelected] = useState<NutritionProduct | null>(null);
  const [grams, setGrams] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [recentOpen, setRecentOpen] = useState(false);
  const [addPanelOpen, setAddPanelOpen] = useState(false);
  const [editingLog, setEditingLog] = useState<NutritionLog | null>(null);
  const [editGrams, setEditGrams] = useState("100");
  const [editMeal, setEditMeal] = useState<MealId>("breakfast");
  const [editPer100, setEditPer100] = useState<Record<Per100Field, string>>({ calories: "", proteins: "", fats: "", carbs: "" });
  const [editError, setEditError] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [ovCal, setOvCal] = useState("");
  const [ovP, setOvP] = useState("");
  const [ovF, setOvF] = useState("");
  const [ovC, setOvC] = useState("");
  const [customOpen, setCustomOpen] = useState(false);
  const customFormVersion = useRef(0);
  const addDialogRef = useModalAccessibility(addPanelOpen, closeAddPanel);
  const editDialogRef = useModalAccessibility(Boolean(editingLog), () => setEditingLog(null));
  const customDialogRef = useModalAccessibility(customOpen, closeCustomProduct);
  const [cName, setCName] = useState("");
  const [cCal, setCCal] = useState("");
  const [cP, setCP] = useState("");
  const [cF, setCF] = useState("");
  const [cC, setCC] = useState("");
  const [customError, setCustomError] = useState<string | null>(null);
  const [recent, setRecent] = useState<QuickProduct[]>(() => loadRecentProducts(ownerId));
  const [favorites, setFavorites] = useState<QuickProduct[]>(() => loadFavoriteProducts(ownerId));
  const [copyingYesterday, setCopyingYesterday] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [barcodeBusy, setBarcodeBusy] = useState(false);
  const [pendingBarcode, setPendingBarcode] = useState("");
  const [barcodeFallback, setBarcodeFallback] = useState<string | null>(null);
  const barcodeLookupVersion = useRef(0);
  const [labelBusy, setLabelBusy] = useState(false);
  const [labelCameraOpen, setLabelCameraOpen] = useState(false);
  const labelLookupVersion = useRef(0);
  const [labelFeedback, setLabelFeedback] = useState<{
    message: string;
    error: boolean;
  } | null>(null);
  const [labelReview, setLabelReview] = useState<NutritionLabelRecognition | null>(null);
  const [okNote, setOkNote] = useState<string | null>(null);
  const productSearchRef = useRef<HTMLInputElement>(null);

  const clearBarcodeLookup = useCallback(() => {
    barcodeLookupVersion.current += 1;
    setPendingBarcode("");
    setBarcodeFallback(null);
    setBarcodeBusy(false);
  }, []);

  function closeAddPanel() {
    clearBarcodeLookup();
    cancelLabelLookup();
    setAddPanelOpen(false);
  }

  const cancelLabelLookup = useCallback(() => {
    labelLookupVersion.current += 1;
    setLabelBusy(false);
    setLabelFeedback(null);
  }, []);

  function resetProductFields() {
    setCName("");
    setCCal("");
    setCP("");
    setCF("");
    setCC("");
  }

  function closeCustomProduct() {
    ++customFormVersion.current;
    cancelLabelLookup();
    setCustomOpen(false);
    setLabelReview(null);
  }

  useEffect(() => {
    setRecent(loadRecentProducts(ownerId));
    setFavorites(loadFavoriteProducts(ownerId));
    setRecentOpen(false);
    setSelected(null);
    setQuery("");
    setSuggestions([]);
    setGrams("");
    setOverrideOpen(false);
    setOkNote(null);
    setAddError(null);
  }, [ownerId]);

  useEffect(() => {
    if (!customOpen) setLabelReview(null);
  }, [customOpen]);

  const reload = useCallback(async (policy?: ReadPolicy) => {
    if (activeScope.current !== scope || useUserStore.getState().user?.id !== scope.ownerId) return;
    const sequence = ++readSequence.current;
    const current = () => activeScope.current === scope && sequence === readSequence.current
      && useUserStore.getState().user?.id === scope.ownerId;
    if (!getStoredToken()) {
      setLoading(false);
      setError(null);
      setData(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const daily = await fetchDailyNutrition(scope.day, policy);
      if (current()) setData(daily);
    } catch (err) {
      if (current()) setError(toUserMessage(err, "Не удалось загрузить дневник"));
    } finally {
      if (current()) setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    setData(null);
    setError(null);
    activeScope.current = scope;
    setEditingLog(null);
    setSavedMealsMode(null);
    setEditError(null);
    setEditBusy(false);
    setSaving(false);
    setCopyingYesterday(false);
    setBarcodeBusy(false);
    setPendingBarcode("");
    setBarcodeFallback(null);
    setLabelBusy(false);
    setLabelFeedback(null);
    return () => {
      if (activeScope.current === scope) activeScope.current = null;
      invalidateReads();
    };
  }, [scope, invalidateReads]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!getStoredToken() || !isOnline()) return;
    void fetchProductCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
  }, []);

  // Typeahead suggestions while typing
  useEffect(() => {
    let cancelled = false;
    const q = query.trim();
    if (!q || selected || !getStoredToken() || !isOnline()) {
      setSuggestions([]);
      setSearchLoading(false);
      setSearchError(null);
      return;
    }
    const queryKey = ["nutrition-products", ownerId, q, 12];
    const cached = queryClient.getQueryData<Awaited<ReturnType<typeof searchProducts>>>(queryKey);
    setSuggestions(cached?.items ?? []);
    setSearchLoading(!cached);
    setSearchError(null);
    const t = window.setTimeout(() => {
      void queryClient.fetchQuery({ queryKey, queryFn: () => searchProducts(q, { limit: 12 }), staleTime: 30_000 })
        .then((res) => {
          if (!cancelled) setSuggestions(res.items);
        })
        .catch(() => {
          if (!cancelled) setSearchError("Не удалось обновить список продуктов. Повторите поиск.");
        })
        .finally(() => { if (!cancelled) setSearchLoading(false); });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [query, selected, ownerId, queryClient, catalogRevision]);

  // Full catalog browser (empty query = all products)
  useEffect(() => {
    let cancelled = false;
    if (!browseOpen || !getStoredToken() || !isOnline()) return;
    const queryKey = ["nutrition-products", ownerId, query.trim(), 40, category];
    const cached = queryClient.getQueryData<Awaited<ReturnType<typeof searchProducts>>>(queryKey);
    setCatalog(cached?.items ?? []);
    setCatalogTotal(cached?.total ?? 0);
    setCatalogLoading(!cached);
    setCatalogError(null);
    const t = window.setTimeout(() => {
      void queryClient.fetchQuery({ queryKey, queryFn: () => searchProducts(query.trim(), {
        limit: 40,
        offset: 0,
        category: category || undefined,
      }), staleTime: 30_000 })
        .then((res) => {
          if (!cancelled) {
            setCatalog(res.items);
            setCatalogTotal(res.total);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setCatalogError("Не удалось обновить каталог. Повторите поиск.");
          }
        })
        .finally(() => { if (!cancelled) setCatalogLoading(false); });
    }, query.trim() ? 250 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [browseOpen, query, category, ownerId, queryClient, catalogRevision]);

  const preview = useMemo(() => {
    if (!selected) return null;
    const g = Number(grams);
    if (!g || g <= 0) return null;
    if (overrideOpen) {
      const product = {
        ...selected,
        calories: Number(ovCal) || 0,
        proteins: Number(ovP) || 0,
        fats: Number(ovF) || 0,
        carbs: Number(ovC) || 0,
      };
      return previewKbju(product, g);
    }
    return previewKbju(selected, g);
  }, [grams, ovC, ovCal, ovF, ovP, overrideOpen, selected]);

  const pickProduct = useCallback((p: NutritionProduct, opts?: { grams?: number; meal?: MealId }) => {
    clearBarcodeLookup();
    cancelLabelLookup();
    setSelected(p);
    setQuery(p.name_ru);
    setSuggestions([]);
    setOvCal(String(p.calories));
    setOvP(String(p.proteins));
    setOvF(String(p.fats));
    setOvC(String(p.carbs));
    setOverrideOpen(false);
    setOkNote(null);
    setAddError(null);
    setGrams(opts?.grams && opts.grams > 0 ? String(opts.grams) : "");
    if (opts?.meal) setMealType(opts.meal);
  }, [clearBarcodeLookup, cancelLabelLookup]);

  /** Drop draft selection before «Добавить» (unsaved product). */
  function clearSelectedDraft() {
    setSelected(null);
    setQuery("");
    setSuggestions([]);
    setGrams("");
    setOverrideOpen(false);
    setOkNote(null);
    setError(null);
    setAddError(null);
  }

  async function pickQuick(q: QuickProduct) {
    const meal =
      q.lastMeal === "breakfast" ||
      q.lastMeal === "lunch" ||
      q.lastMeal === "dinner" ||
      q.lastMeal === "snack"
        ? q.lastMeal
        : undefined;
    const product = await fetchProduct(q.id).catch(() => productFromQuick(q));
    if (!isCurrentScope()) return;
    pickProduct(product, {
      grams: q.lastGrams && q.lastGrams > 0 ? q.lastGrams : undefined,
      meal,
    });
  }

  async function applyMealTemplate(templateId: string) {
    const t = MEAL_TEMPLATES.find((x) => x.id === templateId);
    if (!t || !getStoredToken() || !isOnline()) {
      setError("Шаблоны доступны онлайн после входа");
      return;
    }
    setError(null);
    try {
      const res = await searchProducts(t.query, { limit: 5 });
      if (!isCurrentScope()) return;
      const product = res.items[0];
      if (!product) {
        setError(`Не нашли «${t.query}» в каталоге — введите вручную`);
        setQuery(t.query);
        setMealType(t.meal);
        return;
      }
      pickProduct(product, { grams: t.grams, meal: t.meal });
      setBrowseOpen(false);
      setOkNote(`${t.label}: ${product.name_ru}, ${t.grams} г. Проверьте и нажмите «Добавить».`);
      toast(`${t.label} · проверьте граммы`);
    } catch (err) {
      if (!isCurrentScope()) return;
      setError(toUserMessage(err, "Не удалось применить шаблон"));
    }
  }

  async function submit(closeAfterSave = false) {
    if (!selected || saving) return;
    const g = parseDecimalInput(grams);
    if (g == null || g <= 0 || g > 100_000) {
      setAddError("Укажите граммы больше 0 и не более 100 000");
      return;
    }
    const override = overrideOpen ? PER_100_FIELDS.map(({ key }) => parseDecimalInput({
      calories: ovCal, proteins: ovP, fats: ovF, carbs: ovC,
    }[key])) : null;
    if (override && override.some((value, index) => value == null || value > PER_100_FIELDS[index].max)) {
      setAddError("Заполните ккал и БЖУ на 100 г допустимыми числами");
      return;
    }
    const reviewedValues = override as [number, number, number, number] | null;
    const needsCatalogReview = reviewedValues != null && PER_100_FIELDS.some(({ key }, index) =>
      reviewedValues[index] !== selected[key],
    );
    setSaving(true);
    setError(null);
    setAddError(null);
    try {
      const saved = await addNutritionLog({
        productId: selected.id,
        quantityGrams: g,
        mealType,
        date: day,
        caloriesPer100: reviewedValues?.[0],
        proteinsPer100: reviewedValues?.[1],
        fatsPer100: reviewedValues?.[2],
        carbsPer100: reviewedValues?.[3],
      });
      if (reviewedValues) resetProductSearch();
      if (activeScope.current !== scope || useUserStore.getState().user?.id !== ownerId) return;
      ++readSequence.current;
      setData((current) => applySavedNutritionLog(current, saved));
      trackEvent("nutrition_logged", {
        meal_type: mealType,
        grams: g,
        product_id: selected.id,
        source: "manual",
      });
      setRecent(rememberRecentProduct({
        ...selected,
        ...(reviewedValues ? {
          calories: reviewedValues[0], proteins: reviewedValues[1],
          fats: reviewedValues[2], carbs: reviewedValues[3],
        } : {}),
      }, { grams: g, mealType }, ownerId));
      setQuery("");
      setSelected(null);
      setSuggestions([]);
      setGrams("");
      setOverrideOpen(false);
      void reload(isOnline() ? "fresh" : undefined);
      const mealLabel = MEALS.find((m) => m.id === mealType)?.label ?? mealType;
      setOkNote(needsCatalogReview
        ? `${selected.name_ru} добавлен в «${mealLabel}». БЖУ сохранены для вас и будущих добавлений; общий продукт отправлен на проверку.`
        : `${selected.name_ru} добавлен в «${mealLabel}».${closeAfterSave ? "" : " Можно сразу выбрать следующий продукт."}`);
      toast(`Добавлено · ${selected.name_ru} · ${g} г · ${mealLabel}`);
      if (closeAfterSave) closeAddPanel();
      else window.requestAnimationFrame(() => productSearchRef.current?.focus());
    } catch (err) {
      if (activeScope.current === scope && useUserStore.getState().user?.id === ownerId) {
        setAddError(toUserMessage(err, "Не удалось добавить продукт"));
      }
    } finally {
      if (isCurrentScope()) setSaving(false);
    }
  }

  async function saveEditLog() {
    if (!editingLog || editBusy) return;
    const g = Number(editGrams);
    if (!g || g <= 0) {
      setEditError("Укажите граммовку больше 0");
      return;
    }
    const values = PER_100_FIELDS.map(({ key }) => parseDecimalInput(editPer100[key]));
    if (values.some((value, index) => value == null || value > PER_100_FIELDS[index].max)) {
      setEditError("Проверьте ккал и БЖУ на 100 г: заполните все поля допустимыми числами");
      return;
    }
    const [calories, proteins, fats, carbs] = values as [number, number, number, number];
    const previous = editingLog.calculated_kbj?.per_100_override as Partial<Record<Per100Field, number>> | undefined;
    const changed = PER_100_FIELDS.some(({ key }, index) =>
      values[index] !== Number(previous?.[key] ?? editingLog.product?.[key] ?? 0),
    );
    const sentForReview = changed && PER_100_FIELDS.some(({ key }, index) =>
      values[index] !== Number(editingLog.product?.[key] ?? 0),
    );
    setEditBusy(true);
    setError(null);
    setEditError(null);
    try {
      await updateNutritionLog(editingLog.id, {
        quantityGrams: g,
        mealType: editMeal,
        ...(changed ? {
          caloriesPer100: calories,
          proteinsPer100: proteins,
          fatsPer100: fats,
          carbsPer100: carbs,
        } : {}),
      });
      if (changed) resetProductSearch();
      if (!isCurrentScope()) return;
      setEditingLog(null);
      await reload(isOnline() ? "fresh" : undefined);
      if (!isCurrentScope()) return;
      if (sentForReview) {
        setOkNote("БЖУ сохранены для вас и будущих добавлений. Исправление общего продукта отправлено администратору на проверку.");
      }
      toast(`Обновлено · ${g} г`);
    } catch (err) {
      if (!isCurrentScope()) return;
      setEditError(toUserMessage(err, "Не удалось изменить запись"));
    } finally {
      if (isCurrentScope()) setEditBusy(false);
    }
  }

  async function removeLog(item: NutritionLog) {
    if (editBusy || saving) return;
    const name = item.product?.name_ru ?? "запись";
    // window.confirm often fails silently inside Telegram WebView on mobile
    const ok = await confirmAction(`Удалить «${name}»?`);
    if (!ok || !isCurrentScope()) return;
    setEditBusy(true);
    setError(null);
    try {
      await deleteNutritionLog(item.id);
      if (!isCurrentScope()) return;
      ++readSequence.current;
      if (editingLog?.id === item.id) setEditingLog(null);
      // Optimistic UI so the row disappears even if reload is slow/offline-ish
      setData((prev) => {
        if (!prev || !isCurrentScope()) return prev;
        const meals: DailyNutrition["meals"] = {};
        for (const [mealKey, list] of Object.entries(prev.meals || {})) {
          meals[mealKey] = (list || []).filter((row) => row.id !== item.id);
        }
        return { ...prev, meals, totals: sumMealNutrition(Object.values(meals).flat()) };
      });
      await reload(isOnline() ? "fresh" : undefined);
      if (!isCurrentScope()) return;
      toast("Запись удалена", "info");
    } catch (err) {
      if (!isCurrentScope()) return;
      const msg =
        err && typeof err === "object" && "response" in err
          ? String(
              (err as { response?: { data?: { detail?: string }; status?: number } }).response
                ?.data?.detail ||
                (err as { response?: { status?: number } }).response?.status ||
                "",
            )
          : "";
      setError(
        err instanceof Error
          ? err.message
          : msg
            ? `Не удалось удалить (${msg})`
            : "Не удалось удалить",
      );
      await reload(isOnline() ? "fresh" : undefined);
      if (!isCurrentScope()) return;
    } finally {
      if (isCurrentScope()) setEditBusy(false);
    }
  }

  async function copyYesterday() {
    if (copyingYesterday || saving) return;
    if (!ownerId || !getStoredToken() || !isOnline()) {
      setError("«Как вчера» доступно онлайн");
      return;
    }
    setCopyingYesterday(true);
    setError(null);
    try {
      const sourceDay = shiftISODate(day, -1);
      const previous = await fetchDailyNutrition(sourceDay);
      if (!isCurrentScope()) return;
      if (previous.date !== sourceDay) throw new Error("Сервер вернул рацион за другую дату");
      const entries = yesterdayEntries(previous);
      if (!entries.length) {
        setError("Вчера записей нет");
        return;
      }
      const copiedIds = new Set(await copyPreviousNutritionDay({
        date: day, ownerId, sourceLogIds: entries.map(entry => entry.sourceLogId),
      }));
      if (!isCurrentScope()) return;
      const copied = entries.filter(entry => copiedIds.has(entry.sourceLogId));
      for (const entry of copied) {
        rememberRecentProduct(entry.product, {
          grams: entry.quantityGrams, mealType: entry.mealType,
        }, ownerId);
      }
      if (copied.length) {
        trackEvent("nutrition_logged", {
          meal_type: "mixed",
          grams: copied.reduce((grams, entry) => grams + entry.quantityGrams, 0),
          source: "copy_yesterday",
          items: copied.length,
        });
      } else {
        toast("Рацион за предыдущий день уже скопирован", "info");
      }
      setRecent(loadRecentProducts(ownerId));
      await reload(isOnline() ? "fresh" : undefined);
      if (!isCurrentScope()) return;
    } catch (err) {
      if (!isCurrentScope()) return;
      setError(toUserMessage(err, "Не удалось скопировать вчерашний рацион"));
    } finally {
      if (isCurrentScope()) setCopyingYesterday(false);
    }
  }

  async function submitCustomProduct() {
    if (saving) return;
    const name = cName.trim();
    const values = [cCal, cP, cF, cC];
    const parsed = values.map(parseDecimalInput);
    if (!name) {
      setCustomError("Укажите название продукта");
      return;
    }
    if (values.some((value) => value.trim() === "") || parsed.some((value) => value == null)) {
      setCustomError("Заполните ккал, белки, жиры и углеводы числами от 0");
      return;
    }
    const [calories, proteins, fats, carbs] = parsed as [number, number, number, number];
    if (calories > 1200 || [proteins, fats, carbs].some((value) => value > 100)) {
      setCustomError("Проверьте значения на 100 г: ккал — до 1200, БЖУ — до 100 г");
      return;
    }
    const formVersion = customFormVersion.current;
    setSaving(true);
    setCustomError(null);
    try {
      const product = await createNutritionProduct({
        nameRu: name,
        calories,
        proteins,
        fats,
        carbs,
        category: "custom",
        barcode: pendingBarcode || undefined,
      });
      resetProductSearch();
      if (!isCurrentScope() || customFormVersion.current !== formVersion) return;
      setCustomOpen(false);
      setCName("");
      setCCal("");
      setCP("");
      setCF("");
      setCC("");
      setLabelReview(null);
      setPendingBarcode("");
      setBarcodeFallback(null);
      pickProduct(product);
      setBrowseOpen(false);
      if (!category || category === "custom" || (category === "barcode" && product.barcode)) {
        setCatalog((current) => [product, ...current.filter((item) => item.id !== product.id)]);
        setCatalogTotal((current) => current + (catalog.some((item) => item.id === product.id) ? 0 : 1));
      }
      setOkNote(`${product.name_ru}: продукт создан и выбран. Проверьте граммы и нажмите «Добавить в дневник».`);
      toast("Продукт создан и выбран");
    } catch (err) {
      if (!isCurrentScope() || customFormVersion.current !== formVersion) return;
      setCustomError(toUserMessage(err, "Не удалось создать продукт"));
    } finally {
      if (isCurrentScope()) setSaving(false);
    }
  }

  const handleBarcodeDetected = useCallback(async (code: string) => {
    const digits = String(code || "").replace(/\D/g, "");
    if (digits.length < 8) return;
    const lookupVersion = ++barcodeLookupVersion.current;
    const currentLookup = () => isCurrentScope() && lookupVersion === barcodeLookupVersion.current;
    setBarcodeBusy(true);
    setError(null);
    setOkNote(null);
    setScannerOpen(false);
    try {
      if (!getStoredToken() || !isOnline()) {
        setError("Сканер штрихкода доступен онлайн");
        return;
      }
      const res = await lookupBarcode(digits);
      if (!currentLookup()) return;
      if (!res.found || !res.product) {
        if (res.error === "invalid_barcode") {
          setError("Некорректный штрихкод. Попробуйте ещё раз или сфотографируйте этикетку.");
        }
        setPendingBarcode(res.error === "invalid_barcode" ? "" : digits);
        setBarcodeFallback(
          res.error === "invalid_barcode"
            ? "Не удалось прочитать этот код."
            : `Товар ${digits} пока не найден в каталоге.`,
        );
        return;
      }
      // Only select product + suggested grams — user confirms grams, then taps «Добавить».
      const gramsDefault =
        res.serving_grams && res.serving_grams > 0 ? Math.round(res.serving_grams) : 100;
      pickProduct(res.product, { grams: gramsDefault });
      setPendingBarcode("");
      setBarcodeFallback(null);
      setBrowseOpen(false);
      trackEvent("nutrition_barcode_selected", {
        product_id: res.product.id,
        barcode: digits,
        grams_suggested: gramsDefault,
        source: res.source || (res.created ? "openfoodfacts" : "local"),
      });
      setOkNote(
        `Найден: ${res.product.name_ru}. Укажите граммы (сейчас ${gramsDefault} г) и нажмите «Добавить».`,
      );
    } catch (err) {
      if (!currentLookup()) return;
      setError(toUserMessage(err, "Не удалось распознать штрихкод"));
    } finally {
      if (currentLookup()) setBarcodeBusy(false);
    }
  }, [isCurrentScope, pickProduct]);

  async function handleLabelPhoto(file: File | null) {
    if (!file || labelBusy) return;
    const version = ++labelLookupVersion.current;
    const currentLabel = () => isCurrentScope() && version === labelLookupVersion.current;
    setLabelCameraOpen(false);
    if (!getStoredToken() || !isOnline()) {
      const message = "Распознавание этикетки доступно онлайн после входа";
      setLabelFeedback({ message, error: true });
      toast(message, "error");
      return;
    }
    setLabelBusy(true);
    setError(null);
    setOkNote(null);
    setLabelFeedback({ message: "Подготавливаем фото…", error: false });
    try {
      const prepared = await prepareNutritionLabelImage(file);
      if (!currentLabel()) return;
      setLabelFeedback({ message: "Распознаём этикетку, это может занять несколько секунд…", error: false });
      const result = await recognizeNutritionLabel(prepared);
      if (!currentLabel()) return;
      if (!result.recognized) {
        const message = "Не удалось распознать этикетку. Внесите данные с упаковки вручную.";
        setLabelFeedback({ message: [message, ...result.warnings].join(" "), error: true });
        resetProductFields();
        setLabelReview(null);
        setCustomError(null);
        setCustomOpen(true);
        toast(message, "error", 5000);
        return;
      }
      setCName(result.name_ru ?? "");
      setCCal(result.calories_kcal == null ? "" : String(result.calories_kcal));
      setCP(result.proteins_g == null ? "" : String(result.proteins_g));
      setCF(result.fats_g == null ? "" : String(result.fats_g));
      setCC(result.carbs_g == null ? "" : String(result.carbs_g));
      setLabelReview(result);
      setLabelFeedback(null);
      setCustomError(null);
      setCustomOpen(true);
      trackEvent("nutrition_label_recognized", {
        confidence: result.confidence,
        complete_kbju: [
          result.calories_kcal,
          result.proteins_g,
          result.fats_g,
          result.carbs_g,
        ].every((value) => value != null),
      });
    } catch (err) {
      if (!currentLabel()) return;
      const message = toUserMessage(
        err,
        err instanceof Error ? err.message : "Не удалось распознать этикетку",
      );
      const fallbackMessage = `${message} Внесите данные с упаковки вручную.`;
      resetProductFields();
      setLabelReview(null);
      setLabelFeedback({ message: fallbackMessage, error: true });
      setCustomError(null);
      setCustomOpen(true);
      toast(fallbackMessage, "error", 5000);
    } finally {
      if (currentLabel()) setLabelBusy(false);
    }
  }

  const totals = data?.totals ?? { calories: 0, proteins: 0, fats: 0, carbs: 0 };
  const targets = data?.targets;
  const isAuthed = Boolean(getStoredToken());
  const isToday = day === todayISO();

  return (
    <section className="mx-auto max-w-4xl">
      <Header title="Питание" subtitle={`Дневник · ${formatDayLabel(day)}`} />
      <Link to={`/help-center/nutrition?view=calculator&day=${day}`} className="mb-3 inline-flex min-h-11 items-center text-sm font-medium text-tg-link">
        Что приготовить из продуктов →
      </Link>

      {loading ? <p className="mb-3 text-sm text-tg-hint">Загрузка…</p> : null}
      {error ? <div className="mb-3 rounded-xl bg-tg-secondary p-3 text-sm">{error}</div> : null}
      {okNote ? (
        <div role="status" className="app-card app-card-success mb-3 p-3 text-sm">{okNote}</div>
      ) : null}

      {!isAuthed ? (
        <div className="mb-3 rounded-2xl bg-tg-secondary p-4">
          <p className="text-sm font-semibold">Войдите, чтобы вести дневник</p>
          <p className="mt-1 text-sm text-tg-hint">
            В Telegram — через мини-приложение. В браузере — по электронной почте вверху экрана. После входа откроются
            каталог, сканер и история приёмов.
          </p>
        </div>
      ) : null}

      <NutritionSummaryCard
        day={day}
        isToday={isToday}
        totals={totals}
        targets={targets}
        onPrevious={() => setDay((current) => shiftISODate(current, -1))}
        onToday={() => setDay(todayISO())}
        onNext={() => setDay((current) => shiftISODate(current, 1))}
      />

      <div className={`mb-3 grid gap-2 ${isAuthed && ownerId ? "sm:grid-cols-2" : ""}`}>
        <AppButton
          onClick={(event) => {
            event.currentTarget.focus();
            setAddPanelOpen(true);
          }}
          aria-expanded={addPanelOpen}
          className="nutrition-add-button !mb-0"
        >
          + Добавить продукт
        </AppButton>
        {isAuthed && ownerId ? (
          <AppButton tone="secondary" aria-haspopup="dialog" onClick={() => setSavedMealsMode({ kind: "list" })}>
            Сохранённые приёмы пищи
          </AppButton>
        ) : null}
      </div>

      {savedMealsMode && ownerId ? (
        <SavedMealsDialog key={`${ownerId}:${day}`} mode={savedMealsMode} meals={MEALS} day={day}
          dayLabel={formatDayLabel(day)} ownerId={ownerId} onClose={() => setSavedMealsMode(null)}
          onSaved={() => {
            if (!isCurrentScope()) return;
            setSavedMealsMode(null);
            toast("Приём пищи сохранён");
          }}
          onApplied={(count) => {
            if (!isCurrentScope()) return;
            setSavedMealsMode(null);
            trackEvent("nutrition_logged", { source: "saved_meal", items: count });
            toast("Приём пищи добавлен");
            void reload("fresh");
          }} />
      ) : null}

      {addPanelOpen ? <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 p-3 sm:items-center">
        <div
          ref={addDialogRef}
          role="dialog"
          aria-modal="true"
          aria-label="Добавить продукт"
          tabIndex={-1}
          className="max-h-[calc(100dvh-1.5rem)] w-full max-w-lg overflow-y-auto rounded-2xl"
        >
        <AppCard tone="indigo" className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-tg-hint">{selected ? "Шаг 2 из 2" : "Шаг 1 из 2"}</p>
            <p className="text-base font-semibold">{selected ? "Укажите порцию" : "Выберите продукт"}</p>
          </div>
          {!selected ? (
          <button
            type="button"
            disabled={copyingYesterday || saving}
            onClick={() => void copyYesterday()}
            className="rounded-lg px-2 text-xs text-tg-link disabled:opacity-50"
          >
            {copyingYesterday ? "Копируем…" : "Как вчера"}
          </button>
          ) : null}
        </div>
        {addError ? <p role="alert" className="app-status app-status-danger text-sm">{addError}</p> : null}
        {!selected ? <>
        <button
          type="button"
          disabled={barcodeBusy || labelBusy || saving || !isOnline()}
          onClick={() => {
            setError(null);
            setOkNote(null);
            clearBarcodeLookup();
            cancelLabelLookup();
            setScannerOpen(true);
          }}
          className="w-full rounded-xl bg-tg-bg px-3 py-3 text-sm font-semibold text-tg-link disabled:opacity-50"
        >
          {barcodeBusy ? "Ищем…" : "▦ Сканировать штрихкод"}
        </button>
        <p className="text-xs text-tg-hint">Сканируйте штрихкод или найдите продукт по названию.</p>
        {labelFeedback ? (
          <div
            role={labelFeedback.error ? "alert" : "status"}
            aria-live="polite"
            className={[
              "rounded-xl px-3 py-2 text-xs",
              labelFeedback.error
                ? "bg-red-500/10 text-red-700 dark:text-red-300"
                : "bg-tg-bg text-tg-link",
            ].join(" ")}
          >
            {labelFeedback.message}
          </div>
        ) : null}

        {barcodeFallback ? (
          <div role="status" className="space-y-2 rounded-xl border border-tg-button/20 bg-tg-bg p-3">
            <p className="text-sm font-medium">{barcodeFallback}</p>
            <p className="text-xs text-tg-hint">
              Сфотографируйте пищевую ценность — мы заполним КБЖУ. Если фото не распознается,
              откроется ручной ввод.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  cancelLabelLookup();
                  setLabelCameraOpen(true);
                }}
                className="rounded-xl bg-tg-button px-3 py-2 text-xs font-semibold text-tg-button-text"
              >
                📷 Этикетка
              </button>
              <button
                type="button"
                onClick={() => {
                  cancelLabelLookup();
                  setLabelReview(null);
                  setCustomError(null);
                  setCustomOpen(true);
                }}
                className="rounded-xl bg-tg-secondary px-3 py-2 text-xs font-medium"
              >
                Ввести вручную
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                clearBarcodeLookup();
                cancelLabelLookup();
                setScannerOpen(true);
              }}
              className="w-full rounded-xl px-3 py-2 text-xs text-tg-link"
            >
              Сканировать ещё раз
            </button>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => setTemplatesOpen((value) => !value)}
            aria-expanded={templatesOpen}
            className="w-full text-left text-xs text-tg-link"
          >
            {templatesOpen ? "Скрыть быстрые шаблоны" : "Открыть быстрые шаблоны"} · {MEAL_TEMPLATES.length}
          </button>
          {templatesOpen ? <div className="flex flex-wrap gap-1.5">
            {MEAL_TEMPLATES.map((t) => (
              <button
                key={t.id}
                type="button"
                disabled={saving || !isOnline() || !getStoredToken()}
                onClick={() => void applyMealTemplate(t.id)}
                className="rounded-full bg-tg-bg px-2.5 py-1 text-[11px] disabled:opacity-50"
                title={t.blurb}
              >
                {t.label}
              </button>
            ))}
          </div> : null}
        </div>

        {favorites.length || recent.length ? (
          <div className="space-y-2">
            {favorites.length ? (
              <div>
                <p className="mb-1 text-[11px] text-tg-hint">Избранное</p>
                <div className="flex flex-wrap gap-1.5">
                  {favorites.map((q) => (
                    <button
                      key={`fav-${q.id}`}
                      type="button"
                      onClick={() => pickQuick(q)}
                      className="rounded-full bg-tg-bg px-2.5 py-1 text-[11px]"
                    >
                      ★ {q.name_ru}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            {recent.length ? (
              <div>
                <button
                  type="button"
                  onClick={() => setRecentOpen((value) => !value)}
                  aria-expanded={recentOpen}
                  className="mb-1 w-full text-left text-xs text-tg-link"
                >
                  {recentOpen ? "Скрыть недавние" : "Открыть недавние"} · {recent.length}
                </button>
                {recentOpen ? <div className="flex flex-wrap gap-1.5">
                  {recent.map((q) => (
                    <button
                      key={`rec-${q.id}`}
                      type="button"
                      onClick={() => pickQuick(q)}
                      className="rounded-full bg-tg-bg px-2.5 py-1 text-[11px]"
                    >
                      {q.name_ru}
                      {q.lastGrams ? ` · ${q.lastGrams}г` : ""}
                    </button>
                  ))}
                </div> : null}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2">
          {MEALS.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMealType(m.id)}
              className={[
                "min-h-11 rounded-lg px-3 py-1.5 text-xs",
                mealType === m.id ? "bg-tg-button text-tg-button-text" : "bg-tg-bg",
              ].join(" ")}
            >
              {m.label}
            </button>
          ))}
        </div>
        <label htmlFor={productSearchId} className="sr-only">Поиск продукта</label>
        <input
          id={productSearchId}
          ref={productSearchRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected(null);
          }}
          placeholder="Поиск: яблоко, курица…"
          className="min-h-11 w-full rounded-lg border border-black/10 bg-tg-bg px-3 py-2 text-base"
        />
        {query.trim() && !selected && (searchLoading || searchError) ? (
          <p role="status" className="text-sm text-tg-hint">{searchError ?? "Ищем продукты…"}</p>
        ) : null}
        {suggestions.length > 0 && !selected ? (
          <ul className="max-h-40 overflow-auto rounded-lg bg-tg-bg">
            {suggestions.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className="w-full px-3 py-2 text-left text-sm hover:bg-black/5"
                  onClick={() => pickProduct(p)}
                >
                  {p.name_ru}
                  <span className="ml-2 text-xs text-tg-hint">{p.calories} ккал/100г</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <button
          type="button"
          className="text-xs text-tg-link"
          onClick={() => setBrowseOpen((v) => !v)}
        >
          {browseOpen ? "Скрыть каталог" : "Открыть каталог продуктов"}
          {catalogTotal ? ` · ${catalogTotal}` : ""}
        </button>

        {browseOpen ? (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setCategory("")}
                className={[
                  "rounded-full px-2.5 py-1 text-[11px]",
                  !category ? "bg-tg-button text-tg-button-text" : "bg-tg-bg",
                ].join(" ")}
              >
                Все
              </button>
              {categories.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCategory(c === category ? "" : c)}
                  className={[
                    "rounded-full px-2.5 py-1 text-[11px]",
                    category === c ? "bg-tg-button text-tg-button-text" : "bg-tg-bg",
                  ].join(" ")}
                >
                  {categoryLabel(c)}
                </button>
              ))}
            </div>
            <ul className="max-h-56 overflow-auto rounded-lg bg-tg-bg">
              {catalog.length === 0 ? (
                <li className="px-3 py-2 text-xs text-tg-hint">
                  {!getStoredToken()
                    ? "Войдите, чтобы открыть каталог"
                    : !isOnline()
                      ? "Каталог доступен онлайн"
                      : catalogLoading ? "Загружаем продукты…"
                        : catalogError ?? "Нет продуктов по фильтру"}
                  <Link
                    to="/faq?article=nutrition-add"
                    state={{ returnTo: "/nutrition" }}
                    className="mt-1 block min-h-11 py-3 text-tg-link"
                  >
                    Как добавить продукт другим способом?
                  </Link>
                </li>
              ) : (
                catalog.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className="min-h-11 w-full px-3 py-2 text-left text-sm hover:bg-black/5"
                      onClick={() => pickProduct(p)}
                    >
                      <span className="font-medium">{p.name_ru}</span>
                      <span className="ml-2 text-xs text-tg-hint">
                        {p.calories} ккал · {categoryLabel(p.category)}
                      </span>
                    </button>
                  </li>
                ))
              )}
            </ul>
            {catalog.length > 0 && catalogError ? <p role="status" className="text-sm text-tg-hint">{catalogError}</p> : null}
            {catalogTotal > catalog.length ? (
              <p className="text-[11px] text-tg-hint">
                Показано {catalog.length} из {catalogTotal}. Уточните поиск или категорию.
              </p>
            ) : null}
          </div>
        ) : null}

        <button
          type="button"
          onClick={() => {
            clearBarcodeLookup();
            cancelLabelLookup();
            setLabelReview(null);
            setCustomError(null);
            setCustomOpen(true);
          }}
          className="min-h-11 w-full rounded-xl border border-tg-button/20 px-3 text-sm font-medium text-tg-link"
        >
          + Свой продукт в общий каталог
        </button>
        </> : (
          <div className="flex items-center justify-between gap-2 rounded-xl bg-tg-bg/60 p-3">
            <p className="min-w-0 truncate font-medium">{selected.name_ru}</p>
            <button type="button" onClick={clearSelectedDraft} className="min-h-11 shrink-0 text-xs font-medium text-tg-link">
              Другой продукт
            </button>
          </div>
        )}

        {selected ? <>
        <label className="block text-xs text-tg-hint">
          Граммы
          <DecimalInput
            min={1}
            step={1}
            value={grams}
            onValueChange={setGrams}
            placeholder="например, 120"
            className="mt-1 min-h-11 w-full rounded-lg border border-black/10 bg-tg-bg px-3 py-2 text-base"
          />
        </label>
        <div className="flex flex-wrap gap-1.5">
          {[50, 100, 150, 200, 250].map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGrams(String(g))}
              className={[
                "tap-target rounded-full px-2.5 py-1 text-[11px]",
                String(g) === String(Number(grams) || "")
                  ? "bg-tg-button text-tg-button-text"
                  : "bg-tg-bg text-tg-hint",
              ].join(" ")}
            >
              {g} г
            </button>
          ))}
        </div>

        {selected ? (
          <div className="space-y-2 rounded-xl bg-tg-bg p-3">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="text-xs text-tg-link"
                onClick={() => {
                  const res = toggleFavoriteProduct(selected, ownerId);
                  setFavorites(res.favorites);
                }}
              >
                {favorites.some((f) => f.id === selected.id) ? "★ В избранном" : "☆ В избранное"}
              </button>
              <button
                type="button"
                className="text-xs text-tg-link"
                onClick={() => setOverrideOpen((v) => !v)}
              >
                {overrideOpen ? "Каталожные БЖУ" : "Изменить БЖУ / 100 г"}
              </button>
            </div>
            {overrideOpen ? (
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="text-tg-hint">
                  Ккал/100г
                  <DecimalInput
                    value={ovCal}
                    onValueChange={setOvCal}
                    className="mt-1 w-full rounded-lg border border-black/10 bg-tg-secondary px-2 py-1.5 text-sm"
                  />
                </label>
                <label className="text-tg-hint">
                  Белки
                  <DecimalInput
                    value={ovP}
                    onValueChange={setOvP}
                    className="mt-1 w-full rounded-lg border border-black/10 bg-tg-secondary px-2 py-1.5 text-sm"
                  />
                </label>
                <label className="text-tg-hint">
                  Жиры
                  <DecimalInput
                    value={ovF}
                    onValueChange={setOvF}
                    className="mt-1 w-full rounded-lg border border-black/10 bg-tg-secondary px-2 py-1.5 text-sm"
                  />
                </label>
                <label className="text-tg-hint">
                  Углеводы
                  <DecimalInput
                    value={ovC}
                    onValueChange={setOvC}
                    className="mt-1 w-full rounded-lg border border-black/10 bg-tg-secondary px-2 py-1.5 text-sm"
                  />
                </label>
                <p className="col-span-2 text-[10px] text-tg-hint">
                  Меняет БЖУ только для этой записи (как на упаковке), не весь каталог.
                </p>
              </div>
            ) : (
              <p className="text-xs text-tg-hint">
                На 100 г: {selected.calories} ккал · Б {selected.proteins} · Ж {selected.fats} · У{" "}
                {selected.carbs}
              </p>
            )}
          </div>
        ) : null}

        {preview ? (
          <p className="text-xs text-tg-hint">
            ≈ {preview.calories} ккал · Б {preview.proteins} · Ж {preview.fats} · У {preview.carbs}
          </p>
        ) : null}
        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void submit()}
            className="min-w-0 flex-1 rounded-xl bg-tg-button px-4 py-3 text-sm font-semibold text-tg-button-text disabled:opacity-50"
          >
            {saving ? "Сохраняем…" : "Добавить и продолжить"}
          </button>
          <AppButton
            tone="secondary"
            disabled={saving}
            onClick={() => void submit(true)}
            className="w-full"
          >
            {saving ? "Сохраняем…" : "Добавить и закрыть"}
          </AppButton>
        </div>
        </> : null}
        <button
          type="button"
          onClick={closeAddPanel}
          className="w-full rounded-xl bg-tg-bg px-4 py-3 text-sm font-medium text-tg-hint"
        >
          Закрыть добавление
        </button>
        </AppCard>
        </div>
      </div> : null}

      <div className="nutrition-meals">
        {MEALS.map((m) => {
          const items = data?.meals?.[m.id] ?? [];
          return (
            <AppCard key={m.id} className="nutrition-meal-card">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">{m.label}</p>
                <button
                  type="button"
                  onClick={() => {
                    setMealType(m.id);
                    setAddPanelOpen(true);
                    window.requestAnimationFrame(() => productSearchRef.current?.focus());
                  }}
                  className="min-h-11 px-2 text-xs font-medium text-tg-link"
                >
                  + Добавить
                </button>
              </div>
              {items.length === 0 ? (
                <p className="mt-1 text-xs text-tg-hint">Пусто</p>
              ) : (
                <>
                  <MealNutritionSummary items={items} mealLabel={m.label} />
                  {isAuthed && ownerId ? (
                    <button type="button" className="min-h-11 px-2 text-xs font-medium text-tg-link"
                      aria-haspopup="dialog" aria-label={`Сохранить приём пищи: ${m.label}`}
                      onClick={() => {
                        if (items.length > 30) {
                          toast("В набор можно сохранить до 30 продуктов", "info");
                          return;
                        }
                        setSavedMealsMode({ kind: "save", meal: m, logIds: items.map((item) => item.id) });
                      }}>
                      Сохранить набор
                    </button>
                  ) : null}
                  <ul className="mt-2 space-y-2">
                    {items.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-start justify-between gap-2 rounded-xl bg-tg-bg/60 px-2 py-2 text-sm max-[359px]:flex-col"
                      >
                        <div className="min-w-0">
                          <p className="break-words font-medium">
                            {item.product?.name_ru ?? "Продукт"} · {item.quantity_grams}г
                          </p>
                          <p className="text-xs text-tg-hint">
                            {Number(item.calculated_kbj.calories ?? 0).toFixed(0)} ккал
                          </p>
                        </div>
                        <div className="flex shrink-0 gap-1 max-[359px]:w-full max-[359px]:justify-end">
                          <button
                            type="button"
                            disabled={editBusy}
                            onClick={() => {
                              setEditingLog(item);
                              setEditGrams(String(item.quantity_grams));
                              const prior = item.calculated_kbj?.per_100_override as Partial<Record<Per100Field, number>> | undefined;
                              setEditPer100({
                                calories: String(prior?.calories ?? item.product?.calories ?? 0),
                                proteins: String(prior?.proteins ?? item.product?.proteins ?? 0),
                                fats: String(prior?.fats ?? item.product?.fats ?? 0),
                                carbs: String(prior?.carbs ?? item.product?.carbs ?? 0),
                              });
                              setEditError(null);
                              setEditMeal(
                                (item.meal_type as MealId) in
                                  { breakfast: 1, lunch: 1, dinner: 1, snack: 1 }
                                  ? (item.meal_type as MealId)
                                  : m.id,
                              );
                            }}
                            className="min-h-11 rounded-lg bg-tg-secondary px-3 py-2 text-xs font-medium text-tg-link disabled:opacity-50"
                          >
                            Изменить
                          </button>
                          <button
                            type="button"
                            disabled={editBusy}
                            onClick={() => void removeLog(item)}
                            className="min-h-11 rounded-lg bg-tg-secondary px-3 py-2 text-xs text-tg-hint disabled:opacity-50"
                          >
                            Удалить
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </AppCard>
          );
        })}
      </div>

      {editingLog ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center">
          <div
            ref={editDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="nutrition-edit-title"
            tabIndex={-1}
            className="max-h-[calc(100dvh-1.5rem)] w-full max-w-md space-y-3 overflow-y-auto rounded-2xl bg-tg-bg p-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 id="nutrition-edit-title" className="font-semibold">Изменить запись</h3>
              <button
                type="button"
                aria-label="Закрыть"
                className="tap-target flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-tg-hint"
                onClick={() => setEditingLog(null)}
              >
                ✕
              </button>
            </div>
            <p className="text-sm font-medium">
              {editingLog.product?.name_ru ?? "Продукт"}
            </p>
            {editError ? <p role="alert" className="app-status app-status-danger text-sm">{editError}</p> : null}
            <label className="block text-xs text-tg-hint">
              Граммы
              <DecimalInput
                value={editGrams}
                onValueChange={setEditGrams}
                className="mt-1 min-h-11 w-full rounded-lg bg-tg-secondary px-3 py-2 text-base"
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              {PER_100_FIELDS.map(({ key, label }) => (
                <label key={key} className="block text-xs text-tg-hint">
                  {label}
                  <DecimalInput
                    value={editPer100[key]}
                    onValueChange={(value) => setEditPer100((current) => ({ ...current, [key]: value }))}
                    className="mt-1 min-h-11 w-full rounded-lg bg-tg-secondary px-3 py-2 text-base"
                  />
                </label>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              {MEALS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setEditMeal(m.id)}
                  className={[
                    "min-h-11 rounded-full px-3 py-2 text-sm",
                    editMeal === m.id
                      ? "bg-tg-button text-tg-button-text"
                      : "bg-tg-secondary",
                  ].join(" ")}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={editBusy}
              onClick={() => void saveEditLog()}
              className="w-full rounded-xl bg-tg-button px-4 py-3 text-sm font-semibold text-tg-button-text disabled:opacity-60"
            >
              {editBusy ? "Сохраняем…" : "Сохранить"}
            </button>
            <button
              type="button"
              disabled={editBusy}
              onClick={() => void removeLog(editingLog)}
              className="w-full rounded-xl bg-tg-secondary px-4 py-2.5 text-sm text-tg-hint disabled:opacity-60"
            >
              Удалить запись
            </button>
          </div>
        </div>
      ) : null}

      {customOpen ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center">
          <div
            ref={customDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="custom-product-title"
            tabIndex={-1}
            className="max-h-[calc(100dvh-1.5rem)] w-full max-w-md space-y-3 overflow-y-auto rounded-2xl bg-tg-bg p-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 id="custom-product-title" className="font-semibold">
                {labelReview ? "Проверьте этикетку" : "Новый продукт"}
              </h3>
              <button
                type="button"
                aria-label="Закрыть"
                className="flex min-h-11 min-w-11 items-center justify-center text-tg-hint"
                onClick={closeCustomProduct}
              >
                ✕
              </button>
            </div>
            {labelReview ? (
              <div className="space-y-1 rounded-xl bg-tg-secondary p-3 text-xs text-tg-hint">
                <p className="font-medium text-tg-text">
                  Это черновик: сверьте каждое поле с упаковкой.
                </p>
                {labelReview.basis_label ? <p>{labelReview.basis_label}</p> : null}
                {labelReview.fiber_g != null ||
                labelReview.sugars_g != null ||
                labelReview.salt_g != null ? (
                  <p>
                    Дополнительно на 100 г:
                    {labelReview.fiber_g != null ? ` клетчатка ${labelReview.fiber_g} г` : ""}
                    {labelReview.sugars_g != null ? ` · сахара ${labelReview.sugars_g} г` : ""}
                    {labelReview.salt_g != null ? ` · соль ${labelReview.salt_g} г` : ""}
                  </p>
                ) : null}
                {labelReview.warnings.map((warning) => (
                  <p key={warning} className="text-amber-700 dark:text-amber-300">
                    ⚠ {warning}
                  </p>
                ))}
              </div>
            ) : <div className="space-y-1 text-xs text-tg-hint">
              {labelFeedback?.error ? <p className="text-amber-700 dark:text-amber-300">{labelFeedback.message}</p> : null}
              <p>БЖУ и ккал — на 100 г. Продукт увидят все пользователи.</p>
            </div>}
            {pendingBarcode ? <p className="text-xs text-tg-hint">Штрихкод {pendingBarcode} будет сохранён с этим продуктом.</p> : null}
            <AppField label="Название" value={cName} onChange={(e) => setCName(e.target.value)} className="mt-1 w-full" />
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-tg-hint">Ккал<DecimalInput value={cCal} onValueChange={setCCal} className="app-field mt-1 w-full" /></label>
              <label className="text-xs text-tg-hint">Белки<DecimalInput value={cP} onValueChange={setCP} className="app-field mt-1 w-full" /></label>
              <label className="text-xs text-tg-hint">Жиры<DecimalInput value={cF} onValueChange={setCF} className="app-field mt-1 w-full" /></label>
              <label className="text-xs text-tg-hint">Углеводы<DecimalInput value={cC} onValueChange={setCC} className="app-field mt-1 w-full" /></label>
            </div>
            {customError ? (
              <p role="alert" className="rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">
                {customError}
              </p>
            ) : null}
            <button type="button" disabled={saving} onClick={() => void submitCustomProduct()} className="w-full rounded-xl bg-tg-button px-4 py-3 text-sm font-semibold text-tg-button-text disabled:opacity-60">
              {saving ? "Сохраняем…" : "Создать и выбрать"}
            </button>
          </div>
        </div>
      ) : null}

      {scannerOpen ? (
        <Suspense
          fallback={(
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
              <p role="status" className="rounded-xl border border-white/10 bg-[#101f32] px-4 py-3 text-sm text-white">
                Открываем сканер…
              </p>
            </div>
          )}
        >
          <BarcodeScannerModal
            open
            onClose={() => setScannerOpen(false)}
            onDetected={handleBarcodeDetected}
            onOpenLabel={() => {
              setScannerOpen(false);
              cancelLabelLookup();
              setLabelCameraOpen(true);
            }}
            onManualProduct={() => {
              setScannerOpen(false);
              setPendingBarcode("");
              cancelLabelLookup();
              setLabelReview(null);
              setCustomError(null);
              setCustomOpen(true);
            }}
          />
        </Suspense>
      ) : null}
      <NutritionLabelCameraModal
        open={labelCameraOpen}
        busy={labelBusy}
        onClose={() => setLabelCameraOpen(false)}
        onPhoto={(file) => void handleLabelPhoto(file)}
      />
    </section>
  );
}
