import { z } from "zod";

import { apiClient } from "@/api/client";
import { readPolicyConfig } from "@/api/readPolicy";

const mealTypes = z.enum(["breakfast", "lunch", "dinner", "snack"]);
const savedMealSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  meal_type: mealTypes,
  items: z.array(z.object({
    product_id: z.string().uuid(),
    name_ru: z.string(),
    quantity_grams: z.number(),
  })).min(1).max(30),
});

export type SavedMeal = z.infer<typeof savedMealSchema>;
export type SavedMealType = z.infer<typeof mealTypes>;

type MealOperation = {
  ownerId: string;
  operationId: string;
  date: string;
  mealType: SavedMealType;
};

function mealOperation(input: MealOperation) {
  return {
    expected_owner: input.ownerId,
    operation_id: input.operationId,
    date: input.date,
    meal_type: input.mealType,
  };
}

export async function fetchSavedMeals(ownerId: string): Promise<SavedMeal[]> {
  const { data } = await apiClient.get("/nutrition/saved-meals", {
    ...readPolicyConfig("fresh"), params: { expected_owner: ownerId },
  });
  return z.array(savedMealSchema).parse(data);
}

export async function saveMeal(input: MealOperation & { name: string; sourceLogIds: string[] }): Promise<SavedMeal> {
  const { data } = await apiClient.post("/nutrition/saved-meals", {
    ...mealOperation(input), name: input.name, source_log_ids: input.sourceLogIds,
  });
  return savedMealSchema.parse(data);
}

export async function applySavedMeal(input: MealOperation & { mealId: string; grams: number[] }): Promise<number> {
  const { data } = await apiClient.post(`/nutrition/saved-meals/${input.mealId}/apply`, {
    ...mealOperation(input), grams: input.grams,
  });
  return z.object({ item_count: z.number().int().min(1).max(30) }).parse(data).item_count;
}

export async function deleteSavedMeal(mealId: string, ownerId: string): Promise<void> {
  await apiClient.delete(`/nutrition/saved-meals/${mealId}`, { params: { expected_owner: ownerId } });
}
