import { describe, expect, it } from "vitest";

import type { Workout } from "@/types/workout";
import {
  buildCalendarDays,
  buildNutritionBalance,
  computeDailyVolume,
  computeWorkoutVolume,
  groupNutritionByWeek,
  summarizeNutritionPeriods,
  workoutDateKey,
} from "@/utils/progress";

function workout(partial: Partial<Workout> & Pick<Workout, "id" | "status" | "scheduled_date">): Workout {
  return {
    user_id: "u1",
    program_id: null,
    ai_notes: null,
    rpe: null,
    started_at: null,
    completed_at: null,
    sets: [],
    ...partial,
  };
}

describe("progress utils", () => {
  it("keeps a late-night workout on its plan date in the calendar and its local finish date in volume", () => {
    const late = workout({
      id: "after-midnight", status: "completed", scheduled_date: "2026-11-29",
      completed_at: "2026-11-29T21:15:00Z",
    });
    const legacy = workout({ id: "legacy", status: "completed", scheduled_date: "2026-11-29" });
    expect(workoutDateKey(late, "Europe/Moscow")).toBe("2026-11-30");
    expect(workoutDateKey(legacy, "Europe/Moscow")).toBe("2026-11-29");
    expect(buildCalendarDays([late], 2026, 10).slice(-2).map((day) => day.status)).toEqual(["completed", "none"]);
    expect(computeDailyVolume([late], 2, new Date("2026-11-29T21:20:00Z"), "Europe/Moscow"))
      .toEqual([
        { date: "2026-11-29", volume: 0, workouts: 0 },
        { date: "2026-11-30", volume: 0, workouts: 1 },
      ]);
  });
  it("computes volume from completed sets", () => {
    const w = workout({
      id: "1",
      status: "completed",
      scheduled_date: "2026-07-20",
      sets: [
        {
          id: "s1",
          workout_id: "1",
          exercise_id: "e1",
          set_number: 1,
          reps: 10,
          weight: 50,
          is_completed: true,
          rest_time_sec: 60,
        },
        {
          id: "s2",
          workout_id: "1",
          exercise_id: "e1",
          set_number: 2,
          reps: 8,
          weight: 50,
          is_completed: false,
          rest_time_sec: 60,
        },
      ],
    });
    expect(computeWorkoutVolume(w)).toBe(500);
  });

  it("uses the same per-hand snapshot as backend analytics", () => {
    const w = workout({
      id: "canonical-load",
      status: "completed",
      scheduled_date: "2026-08-28",
      sets: [
        {
          id: "total", workout_id: "canonical-load", exercise_id: "e1",
          set_number: 1, reps: 10, weight: 50, weight_mode: "total",
          is_completed: true, rest_time_sec: 60,
        },
        {
          id: "per-hand", workout_id: "canonical-load", exercise_id: "e2",
          set_number: 1, reps: 8, weight: 12.5, weight_mode: "per_hand",
          is_completed: true, rest_time_sec: 60,
        },
        {
          id: "reps-only", workout_id: "canonical-load", exercise_id: "e3",
          set_number: 1, reps: 15, weight: null,
          is_completed: true, rest_time_sec: 60,
        },
        {
          id: "timed", workout_id: "canonical-load", exercise_id: "e4",
          set_number: 1, reps: null, weight: null, duration_sec: 60,
          is_completed: true, rest_time_sec: 60,
        },
      ],
    });

    expect(computeWorkoutVolume(w)).toBe(700);
  });

  it("builds 14-day volume series", () => {
    const today = new Date(2026, 6, 22, 12, 0, 0);
    const items = [
      workout({
        id: "a",
        status: "completed",
        scheduled_date: "2026-07-22",
        completed_at: "2026-07-22T10:00:00",
        sets: [
          {
            id: "s1",
            workout_id: "a",
            exercise_id: "e1",
            set_number: 1,
            reps: 5,
            weight: 100,
            is_completed: true,
            rest_time_sec: null,
          },
        ],
      }),
    ];
    const series = computeDailyVolume(items, 14, today);
    expect(series).toHaveLength(14);
    expect(series[series.length - 1]?.volume).toBe(500);
  });

  it("builds nutrition balance vs daily target", () => {
    const summary = buildNutritionBalance({
      days: [
        { date: "2026-07-20", calories: 2000, target_calories: 2440, delta_calories: -440, has_logs: true },
        { date: "2026-07-21", calories: 2600, target_calories: 2440, delta_calories: 160, has_logs: true },
      ],
      daily_target_calories: 2440,
      period_target_calories: 4880,
      period_eaten_calories: 4600,
      period_delta_calories: -280,
    });
    expect(summary.dailyTarget).toBe(2440);
    expect(summary.days[0]?.delta).toBe(-440);
    expect(summary.periodDelta).toBe(-280);
  });

  it("groups nutrition days into weeks", () => {
    const days = [
      { date: "2026-07-20", calories: 100, target: 2440, delta: -2340, hasLogs: true },
      { date: "2026-07-21", calories: 200, target: 2440, delta: -2240, hasLogs: true },
      { date: "2026-07-27", calories: 300, target: 2440, delta: -2140, hasLogs: true },
    ];
    const weeks = groupNutritionByWeek(days);
    // 2026-07-20 Mon + 07-21 Tue → one week; 07-27 Mon → next week
    expect(weeks).toHaveLength(2);
    expect(weeks[0]?.calories).toBe(300); // 100+200
    expect(weeks[1]?.calories).toBe(300);
  });

  it("uses only logged days for the calorie comparison and keeps empty weeks without a balance", () => {
    const today = new Date(2026, 6, 27, 12, 0, 0);
    const summary = buildNutritionBalance({
      daily_target_calories: 2000,
      period_target_calories: 8000,
      period_eaten_calories: 2000,
      period_delta_calories: -6000,
      days: [
        { date: "2026-07-20", calories: 2000, has_logs: true },
        { date: "2026-07-21", calories: 0, has_logs: false, delta_calories: -2000 },
        { date: "2026-07-22", calories: 0, has_logs: false },
        { date: "2026-07-27", calories: 0, has_logs: false },
      ],
    });

    expect(groupNutritionByWeek(summary.days)).toMatchObject([
      { hasLogs: true, calories: 2000, target: 2000, delta: 0 },
      { hasLogs: false, target: null, delta: null },
    ]);
    expect(summary.days[1]?.delta).toBeNull();
    expect(summary.periodDelta).toBe(-6000);
    expect(summarizeNutritionPeriods(summary.days, summary.dailyTarget, today)).toMatchObject({
      day: { daysWithLogs: 0, target: null, delta: null },
      month: { daysCount: 4, daysWithLogs: 1, target: 2000, eaten: 2000, delta: 0 },
    });
  });

  it("includes logged zero calories and withholds a comparison if a logged day has no target", () => {
    const today = new Date(2026, 6, 21, 12, 0, 0);
    const days = [
      { date: "2026-07-20", calories: 0, target: 2000, delta: -2000, hasLogs: true },
      { date: "2026-07-21", calories: 1500, target: null, delta: null, hasLogs: true },
    ];
    expect(groupNutritionByWeek(days)[0]).toMatchObject({ hasLogs: true, target: null, delta: null });
    expect(summarizeNutritionPeriods(days, null, today).week).toMatchObject({
      daysWithLogs: 2, eaten: 1500, target: null, delta: null,
    });
  });

  it("summarizes day / week / month calorie windows", () => {
    // 2026-07-25 is Saturday
    const today = new Date(2026, 6, 25, 12, 0, 0);
    const days = [
      { date: "2026-07-01", calories: 1000, target: 2000, delta: -1000, hasLogs: true },
      { date: "2026-07-20", calories: 1500, target: 2000, delta: -500, hasLogs: true }, // Mon
      { date: "2026-07-21", calories: 1600, target: 2000, delta: -400, hasLogs: true },
      { date: "2026-07-25", calories: 1800, target: 2000, delta: -200, hasLogs: true }, // Sat today
    ];
    const p = summarizeNutritionPeriods(days, 2000, today);
    expect(p.day.eaten).toBe(1800);
    expect(p.day.target).toBe(2000);
    expect(p.day.delta).toBe(-200);
    // week Mon 20 .. Sat 25 → only days present: 20,21,25
    expect(p.week.eaten).toBe(1500 + 1600 + 1800);
    expect(p.week.target).toBe(6000);
    // month from Jul 1
    expect(p.month.eaten).toBe(1000 + 1500 + 1600 + 1800);
    expect(p.month.label).toBe("Этот месяц");
    expect(p.week.label).toBe("Эта неделя");
    expect(p.day.label).toBe("Сегодня");
  });
});
