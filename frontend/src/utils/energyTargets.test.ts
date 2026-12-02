import { describe, expect, it } from "vitest";

import {
  ageFromBirthDate,
  birthYearFromDate,
  isFemaleSex,
  parseLocalDateInput,
  previewEnergyTargets,
  resolveAdjustmentPct,
} from "@/utils/energyTargets";

describe("energyTargets", () => {
  it("computes age from birth date", () => {
    expect(ageFromBirthDate("1996-07-22", new Date("2026-07-22"))).toBe(30);
  });

  it("parses YYYY-MM-DD as local calendar date (no UTC day shift)", () => {
    const d = parseLocalDateInput("1990-05-01");
    expect(d).not.toBeNull();
    expect(d!.getFullYear()).toBe(1990);
    expect(d!.getMonth()).toBe(4);
    expect(d!.getDate()).toBe(1);
    expect(birthYearFromDate("1990-05-01")).toBe(1990);
  });

  it("fills age before birthday this year", () => {
    expect(ageFromBirthDate("2000-12-31", new Date("2026-01-01"))).toBe(25);
    expect(ageFromBirthDate("2000-01-01", new Date("2026-01-01"))).toBe(26);
  });

  it("defaults deficit for lose_fat", () => {
    expect(resolveAdjustmentPct({ primaryGoal: "lose_fat" })).toBe(-15);
  });

  it("matches Mifflin–St Jeor reference for male 80/180/30 moderate −15%", () => {
    // BMR = 10*80 + 6.25*180 - 5*30 + 5 = 1780
    // TDEE = 1780 * 1.55 = 2759
    // target = 2759 * 0.85 = 2345.15 → 2345
    const r = previewEnergyTargets({
      sex: "male",
      weightKg: 80,
      heightCm: 180,
      age: 30,
      activityLevel: "moderate",
      primaryGoal: "lose_fat",
      calorieAdjustmentPct: -15,
    });
    expect(r.complete).toBe(true);
    if (r.complete) {
      expect(r.bmr).toBe(1780);
      expect(r.tdee).toBe(2759);
      expect(r.caloriesTarget).toBe(2345);
      expect(r.macros).not.toBeNull();
      if (r.macros) expect(r.macros.proteins).toBeGreaterThan(100);
    }
  });

  it("treats Russian female sex for BMR and 1200 floor", () => {
    expect(isFemaleSex("женский")).toBe(true);
    expect(isFemaleSex("female")).toBe(true);
    expect(isFemaleSex("male")).toBe(false);
    const r = previewEnergyTargets({
      sex: "женский",
      weightKg: 45,
      heightCm: 155,
      age: 50,
      activityLevel: "sedentary",
      primaryGoal: "lose_fat",
      calorieAdjustmentPct: -30,
    });
    expect(r.complete).toBe(true);
    if (r.complete) {
      // BMR female = 10*45 + 6.25*155 - 5*50 - 161 = 1008.75 → 1009
      expect(r.bmr).toBe(Math.round(10 * 45 + 6.25 * 155 - 5 * 50 - 161));
      expect(r.caloriesTarget).toBe(1200);
      expect(r.calorieFloorApplied).toBe(true);
    }
  });

  it("does not silently apply the male formula when sex is unspecified", () => {
    const missing = previewEnergyTargets({
      sex: "unspecified",
      weightKg: 70,
      heightCm: 170,
      age: 30,
    });
    expect(missing).toEqual({ complete: false, reason: "need_sex_or_manual_target" });

    const manual = previewEnergyTargets({
      sex: "unspecified",
      weightKg: 70,
      manualCalorieTarget: 2100,
      primaryGoal: "maintain",
    });
    expect(manual.complete).toBe(true);
    if (manual.complete) {
      expect(manual.formula).toBe("manual");
      expect(manual.caloriesTarget).toBe(2100);
      expect(manual.bmr).toBeNull();
      expect(manual.tdee).toBeNull();
    }
  });

  it("does not silently apply the male formula for an unknown legacy value", () => {
    const result = previewEnergyTargets({
      sex: "unknown",
      weightKg: 70,
      heightCm: 170,
      age: 30,
    });
    expect(result).toEqual({ complete: false, reason: "need_sex_or_manual_target" });
  });

  it("uses body weight for maintenance protein without a fixed minimum", () => {
    expect(previewEnergyTargets({
      sex: "female", weightKg: 44, heightCm: 155, age: 30, activityLevel: "sedentary",
    })).toMatchObject({ macros: { proteins: 70 } });
  });

  it("uses the API activity default when the level is absent", () => {
    expect(previewEnergyTargets({
      sex: "female", weightKg: 60, heightCm: 165, age: 30, daysPerWeek: 2,
    })).toMatchObject({ activity: "moderate", caloriesTarget: 2046 });
  });

  it("keeps manual calories when the suggested macros cannot fit", () => {
    expect(previewEnergyTargets({
      sex: "unspecified", weightKg: 120, primaryGoal: "lose_fat", manualCalorieTarget: 800,
    })).toMatchObject({ caloriesTarget: 800, macros: null });
  });

  it("keeps estimated calories when the suggested macros cannot fit", () => {
    expect(previewEnergyTargets({
      sex: "female", weightKg: 150, heightCm: 155, age: 50, primaryGoal: "lose_fat",
      activityLevel: "sedentary", calorieAdjustmentPct: -40,
    })).toMatchObject({ caloriesTarget: 1482, macros: null });
  });

  it("does not use the adult formula for a minor", () => {
    expect(previewEnergyTargets({
      sex: "female", weightKg: 45, heightCm: 150, age: 13, primaryGoal: "lose_fat",
      activityLevel: "sedentary",
    })).toEqual({ complete: false, reason: "adult_formula_only" });
  });

  it("preserves a minor's manual calorie target without suggesting macros", () => {
    expect(previewEnergyTargets({
      sex: "unspecified", weightKg: 45, age: 13, manualCalorieTarget: 1800,
    })).toMatchObject({ caloriesTarget: 1800, macros: null });
  });
});
