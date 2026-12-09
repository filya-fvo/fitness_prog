import { z } from "zod";
import { readPolicyConfig, type ReadPolicy } from "./readPolicy";

import { OCR_API_TIMEOUT_MS, apiClient } from "@/api/client";

const productSchema = z.object({
  id: z.string().uuid(),
  name_ru: z.string(),
  barcode: z.string().nullable().optional(),
  calories: z.number(),
  proteins: z.number(),
  fats: z.number(),
  carbs: z.number(),
  category: z.string().nullable().optional(),
  source: z.string(),
});

const logSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  date: z.string(),
  meal_type: z.string(),
  product_id: z.string().uuid(),
  quantity_grams: z.number(),
  calculated_kbj: z.record(z.any()).default({}),
  product: productSchema.nullable().optional(),
});

const targetsSchema = z.object({
  complete: z.boolean(),
  reason: z.string().nullable().optional(),
  formula: z.string().nullable().optional(),
  sex: z.string().nullable().optional(),
  age: z.number().nullable().optional(),
  birth_date: z.string().nullable().optional(),
  weight_kg: z.number().nullable().optional(),
  height_cm: z.number().nullable().optional(),
  activity_level: z.string().nullable().optional(),
  activity_factor: z.number().nullable().optional(),
  bmr: z.number().nullable().optional(),
  tdee: z.number().nullable().optional(),
  calorie_adjustment_pct: z.number().nullable().optional(),
  calorie_floor_applied: z.boolean().optional(),
  calories_target: z.number().nullable().optional(),
  macros: z
    .object({
      proteins_g: z.number().optional(),
      fats_g: z.number().optional(),
      carbs_g: z.number().optional(),
    })
    .nullable()
    .optional(),
  primary_goal: z.string().nullable().optional(),
});

const dailySchema = z.object({
  date: z.string(),
  totals: z.object({
    calories: z.number(),
    proteins: z.number(),
    fats: z.number(),
    carbs: z.number(),
  }),
  meals: z.record(z.array(logSchema)),
  targets: targetsSchema.nullable().optional(),
});

export type NutritionProduct = z.infer<typeof productSchema>;
export type NutritionLog = z.infer<typeof logSchema>;
export type DailyNutrition = z.infer<typeof dailySchema>;
export type EnergyTargets = z.infer<typeof targetsSchema>;

export async function searchProducts(
  q: string,
  opts?: { limit?: number; offset?: number; category?: string },
): Promise<{ items: NutritionProduct[]; total: number }> {
  const { data } = await apiClient.get("/nutrition/products", {
    params: {
      q,
      limit: opts?.limit ?? 30,
      offset: opts?.offset ?? 0,
      category: opts?.category || undefined,
    },
  });
  return z.object({ items: z.array(productSchema), total: z.number() }).parse(data);
}

export async function fetchProduct(productId: string): Promise<NutritionProduct> {
  const { data } = await apiClient.get(`/nutrition/products/${productId}`);
  return productSchema.parse(data);
}

export async function fetchProductCategories(): Promise<string[]> {
  const { data } = await apiClient.get("/nutrition/categories");
  const parsed = z.object({ items: z.array(z.string()), total: z.number() }).parse(data);
  return parsed.items;
}

export async function copyPreviousNutritionDay(input: {
  date: string;
  ownerId: string;
  sourceLogIds: string[];
}): Promise<string[]> {
  const { data } = await apiClient.post("/nutrition/log/copy-previous", {
    date: input.date,
    expected_owner: input.ownerId,
    source_log_ids: input.sourceLogIds,
  });
  return z.object({ copied_source_ids: z.array(z.string().uuid()) }).parse(data).copied_source_ids;
}

export type NutritionMealType = "breakfast" | "lunch" | "dinner" | "snack";

export async function logGuideRecipe(input: {
  recipeId: string;
  portions: number;
  day: string;
  meal: NutritionMealType;
  owner: string;
  operationId: string;
}): Promise<void> {
  const { data } = await apiClient.post(`/nutrition/guide/recipes/${encodeURIComponent(input.recipeId)}/log`, {
    expected_owner: input.owner,
    operation_id: input.operationId,
    date: input.day,
    meal_type: input.meal,
    portions: input.portions,
  });
  z.object({ item_count: z.literal(1) }).parse(data);
}


export async function addNutritionLog(input: {
  productId: string;
  quantityGrams: number;
  mealType: "breakfast" | "lunch" | "dinner" | "snack";
  date?: string;
  /** Optional KBJU per 100g override for this log only */
  caloriesPer100?: number;
  proteinsPer100?: number;
  fatsPer100?: number;
  carbsPer100?: number;
}): Promise<NutritionLog> {
  const { data } = await apiClient.post("/nutrition/log", {
    product_id: input.productId,
    quantity_grams: input.quantityGrams,
    meal_type: input.mealType,
    date: input.date,
    calories_per_100: input.caloriesPer100,
    proteins_per_100: input.proteinsPer100,
    fats_per_100: input.fatsPer100,
    carbs_per_100: input.carbsPer100,
  });
  return logSchema.parse(data);
}

export async function updateNutritionLog(
  logId: string,
  input: {
    quantityGrams?: number;
    mealType?: "breakfast" | "lunch" | "dinner" | "snack";
    caloriesPer100?: number;
    proteinsPer100?: number;
    fatsPer100?: number;
    carbsPer100?: number;
  },
): Promise<NutritionLog> {
  const { data } = await apiClient.put(`/nutrition/log/${logId}`, {
    quantity_grams: input.quantityGrams,
    meal_type: input.mealType,
    calories_per_100: input.caloriesPer100,
    proteins_per_100: input.proteinsPer100,
    fats_per_100: input.fatsPer100,
    carbs_per_100: input.carbsPer100,
  });
  return logSchema.parse(data);
}

export async function deleteNutritionLog(logId: string): Promise<void> {
  try {
    await apiClient.delete(`/nutrition/log/${logId}`);
  } catch (err) {
    // Idempotent: already deleted / missing is OK for UI
    const status =
      err && typeof err === "object" && "response" in err
        ? (err as { response?: { status?: number } }).response?.status
        : undefined;
    if (status === 404) return;
    throw err;
  }
}

export async function createNutritionProduct(input: {
  nameRu: string;
  calories: number;
  proteins: number;
  fats: number;
  carbs: number;
  category?: string;
  barcode?: string;
}): Promise<NutritionProduct> {
  const { data } = await apiClient.post("/nutrition/products", {
    name_ru: input.nameRu,
    calories: input.calories,
    proteins: input.proteins,
    fats: input.fats,
    carbs: input.carbs,
    category: input.category ?? "custom",
    barcode: input.barcode,
  });
  return productSchema.parse(data);
}

const barcodeLookupSchema = z.object({
  found: z.boolean(),
  barcode: z.string(),
  source: z.string().nullable().optional(),
  product: productSchema.nullable().optional(),
  serving_grams: z.number().nullable().optional(),
  created: z.boolean().optional().default(false),
  error: z.string().nullable().optional(),
});

export type BarcodeLookup = z.infer<typeof barcodeLookupSchema>;

export async function lookupBarcode(code: string): Promise<BarcodeLookup> {
  const clean = String(code || "").replace(/\D/g, "");
  const { data } = await apiClient.get(`/nutrition/barcode/${encodeURIComponent(clean)}`);
  return barcodeLookupSchema.parse(data);
}

const nutritionLabelRecognitionSchema = z.object({
  recognized: z.boolean(),
  name_ru: z.string().nullable().optional(),
  basis_label: z.string().nullable().optional(),
  serving_grams: z.number().nullable().optional(),
  calories_kcal: z.number().nullable().optional(),
  proteins_g: z.number().nullable().optional(),
  fats_g: z.number().nullable().optional(),
  carbs_g: z.number().nullable().optional(),
  fiber_g: z.number().nullable().optional(),
  sugars_g: z.number().nullable().optional(),
  salt_g: z.number().nullable().optional(),
  confidence: z.number().min(0).max(1),
  warnings: z.array(z.string()).default([]),
  remaining_requests: z.number().nullable().optional(),
});

export type NutritionLabelRecognition = z.infer<typeof nutritionLabelRecognitionSchema>;

export async function recognizeNutritionLabel(image: File): Promise<NutritionLabelRecognition> {
  const body = new FormData();
  body.append("image", image, image.name);
  const { data } = await apiClient.post("/nutrition/label/recognize", body, {
    timeout: OCR_API_TIMEOUT_MS,
  });
  return nutritionLabelRecognitionSchema.parse(data);
}

export async function fetchDailyNutrition(date?: string, policy?: ReadPolicy): Promise<DailyNutrition> {
  const { data } = await apiClient.get("/nutrition/daily", {
    ...readPolicyConfig(policy),
    params: date ? { date } : undefined,
  });
  return dailySchema.parse(data);
}

export async function fetchEnergyTargets(): Promise<EnergyTargets> {
  const { data } = await apiClient.get("/nutrition/targets");
  return targetsSchema.parse(data);
}

const rangeDaySchema = z.object({
  date: z.string(),
  calories: z.number(),
  proteins: z.number().optional().default(0),
  fats: z.number().optional().default(0),
  carbs: z.number().optional().default(0),
  has_logs: z.boolean().optional().default(false),
  target_calories: z.number().nullable().optional(),
  delta_calories: z.number().nullable().optional(),
});

const rangeSchema = z.object({
  start: z.string(),
  end: z.string(),
  days: z.array(rangeDaySchema),
  targets: targetsSchema.nullable().optional(),
  daily_target_calories: z.number().nullable().optional(),
  period_target_calories: z.number().nullable().optional(),
  period_eaten_calories: z.number().optional().default(0),
  period_delta_calories: z.number().nullable().optional(),
});

export type NutritionRangeDay = z.infer<typeof rangeDaySchema>;
export type NutritionRange = z.infer<typeof rangeSchema>;

export async function fetchNutritionRange(opts?: {
  days?: number;
  end?: string;
  readPolicy?: ReadPolicy;
}): Promise<NutritionRange> {
  const { data } = await apiClient.get("/nutrition/range", {
    ...readPolicyConfig(opts?.readPolicy),
    params: {
      days: opts?.days ?? 7,
      end: opts?.end,
    },
  });
  return rangeSchema.parse(data);
}

/** Local KBJU preview while typing grams (per 100g product macros). */
export function previewKbju(product: NutritionProduct, grams: number) {
  const f = grams / 100;
  return {
    calories: Math.round(product.calories * f * 100) / 100,
    proteins: Math.round(product.proteins * f * 100) / 100,
    fats: Math.round(product.fats * f * 100) / 100,
    carbs: Math.round(product.carbs * f * 100) / 100,
  };
}
