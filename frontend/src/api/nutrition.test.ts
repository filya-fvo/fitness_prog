import { afterEach, describe, expect, it, vi } from "vitest";

import { OCR_API_TIMEOUT_MS, apiClient } from "./client";
import { fetchEnergyTargets, recognizeNutritionLabel } from "./nutrition";

describe("fetchEnergyTargets", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([{}, { calorie_floor_applied: true }])("accepts floor metadata %j", async (metadata) => {
    const data = { complete: true, calories_target: 1200, macros: null, ...metadata };
    vi.spyOn(apiClient, "get").mockResolvedValue({ data });

    expect(await fetchEnergyTargets()).toEqual(data);
  });
});

describe("recognizeNutritionLabel", () => {
  afterEach(() => vi.restoreAllMocks());

  it("sends the image as multipart form data", async () => {
    const response = {
      recognized: false,
      name_ru: null,
      basis_label: null,
      serving_grams: null,
      calories_kcal: null,
      proteins_g: null,
      fats_g: null,
      carbs_g: null,
      fiber_g: null,
      sugars_g: null,
      salt_g: null,
      confidence: 0,
      warnings: ["Таблица не найдена"],
      remaining_requests: 9,
    };
    const post = vi.spyOn(apiClient, "post").mockResolvedValue({ data: response });
    const image = Object.assign(new Blob(["jpeg"], { type: "image/jpeg" }), {
      name: "label.jpg",
    }) as File;

    await recognizeNutritionLabel(image);

    expect(post).toHaveBeenCalledWith(
      "/nutrition/label/recognize",
      expect.any(FormData),
      { timeout: OCR_API_TIMEOUT_MS },
    );
    const form = post.mock.calls[0]?.[1] as FormData;
    expect(form.get("image")).toBeTruthy();
  });
});
