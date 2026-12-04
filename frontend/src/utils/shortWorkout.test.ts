import { describe, expect, it } from "vitest";

import type { WorkoutPlan } from "@/types/workout";
import { applyShortWorkout, previewShortWorkout } from "./shortWorkout";

const original: WorkoutPlan = {
  execution_version: 2,
  title: "Тренировка A",
  day_index: 2,
  location: "gym",
  exercises: [
    { exercise_id: "a", order: 1, target_sets: 3, rest_sec: 90 },
    { exercise_id: "b", order: 2, target_sets: 3 },
    { exercise_id: "c", order: 3, target_sets: 3 },
    { exercise_id: "d", order: 4, target_sets: 4, rest_sec: 90 },
  ],
  groups: [{ id: "group", kind: "superset", exercise_ids: ["b", "c"], rounds: 3, transition_sec: 15, round_rest_sec: 120 }],
};

describe("short workout preview", () => {
  it("fits the time budget without altering the source plan or splitting linked rounds", () => {
    const snapshot = structuredClone(original);
    const preview = previewShortWorkout(original, 20, "gym");
    expect(preview.kind).toBe("shortened");
    if (preview.kind !== "shortened") return;
    expect(preview.estimatedMinutes).toBeLessThanOrEqual(20);
    expect(preview.plan.exercises.map(row => row.exercise_id)).toEqual(["a", "b", "c", "d"]);
    expect(preview.plan.exercises[1].target_sets).toBe(preview.plan.exercises[2].target_sets);
    expect(preview.plan.groups?.[0].rounds).toBe(preview.plan.exercises[1].target_sets);
    expect(preview.plan.day_index).toBe(original.day_index);
    expect(applyShortWorkout(original, preview.selection)).toEqual(preview.plan);
    expect(original).toEqual(snapshot);
  });

  it("never removes only part of a method or accepts a changed exercise selection", () => {
    const method = { set_number: 1, kind: "cluster" as const, parts: [{ target_reps: 4, pause_after_sec: 30 }, { target_reps: 4, pause_after_sec: 0 }] };
    const grouped: WorkoutPlan = { ...original, exercises: original.exercises.map(row =>
      row.exercise_id === "b" ? { ...row, set_methods: [method, { ...method, set_number: 3 }] } : row) };
    const selection = { budget_minutes: 20 as const, exercises: [{ exercise_id: "a", target_sets: 3 }, { exercise_id: "b", target_sets: 1 }, { exercise_id: "c", target_sets: 1 }] };
    expect(applyShortWorkout(grouped, selection).exercises[1].set_methods).toEqual([method]);
    expect(() => applyShortWorkout(grouped, { ...selection, exercises: selection.exercises.slice(0, 2) })).toThrow(/План изменился/);
  });

  it("reports when the full plan fits or even its first indivisible block is too long", () => {
    const row = { exercise_id: "a", order: 1, target_sets: 1 };
    expect(previewShortWorkout({ exercises: [row] }, 20, "home").kind).toBe("full_fits");
    expect(previewShortWorkout({ exercises: [{ ...row, target: { kind: "timed", duration_sec: 2000 } }] }, 20, "home").kind).toBe("unavailable");
  });
});
