import type { WorkoutPlan } from "@/types/workout";
import { buildExecutionTimingPreview } from "./workoutExecution";

export type ShortWorkoutBudget = 20 | 30;
export type ShortWorkoutSelection = {
  budget_minutes: ShortWorkoutBudget;
  exercises: Array<{ exercise_id: string; target_sets: number }>;
};

type ShortWorkoutPreview =
  | { kind: "full_fits"; estimatedMinutes: number }
  | { kind: "unavailable" }
  | { kind: "shortened"; plan: WorkoutPlan; selection: ShortWorkoutSelection; estimatedMinutes: number };

function orderedExercises(plan: WorkoutPlan) {
  return [...plan.exercises].sort((a, b) => a.order - b.order);
}

function changedPlan(): never {
  throw new Error("План изменился. Откройте короткий вариант снова.");
}

function shortTitle(plan: WorkoutPlan, budget: ShortWorkoutBudget): string {
  return `${plan.title || "Тренировка"} · короткая (${budget} мин)`;
}

/** Transport and Native SQLite use the same materialized plan. The queued source remains intact. */
export function applyShortWorkout(plan: WorkoutPlan, selection: ShortWorkoutSelection): WorkoutPlan {
  const rows = orderedExercises(plan);
  if (!selection.exercises.length || selection.exercises.length > rows.length ||
    (selection.exercises.length === rows.length && selection.exercises.every((item, index) => item.target_sets === rows[index].target_sets))) {
    changedPlan();
  }
  const exercises = selection.exercises.map((item, index) => {
    const row = rows[index];
    if (item.exercise_id !== row.exercise_id || !Number.isInteger(item.target_sets) ||
      item.target_sets < 1 || item.target_sets > row.target_sets) changedPlan();
    return {
      ...row,
      target_sets: item.target_sets,
      ...(row.set_methods ? { set_methods: row.set_methods.filter(method => method.set_number <= item.target_sets) } : {}),
    };
  });
  const counts = new Map(exercises.map(row => [row.exercise_id, row.target_sets]));
  const groups = (plan.groups ?? []).flatMap(group => {
    const rounds = counts.get(group.exercise_ids[0]);
    if (group.exercise_ids.some(id => counts.get(id) !== rounds)) changedPlan();
    return rounds === undefined ? [] : [{ ...group, rounds }];
  });
  return { ...plan, title: shortTitle(plan, selection.budget_minutes), exercises, ...(plan.groups ? { groups } : {}) };
}

export function isShortWorkoutMatch(plan: WorkoutPlan, selection: ShortWorkoutSelection): boolean {
  if (!plan.title?.endsWith(` · короткая (${selection.budget_minutes} мин)`)) return false;
  const rows = orderedExercises(plan);
  return rows.length === selection.exercises.length &&
    rows.every((row, i) => row.exercise_id === selection.exercises[i].exercise_id && row.target_sets === selection.exercises[i].target_sets);
}

function estimateSeconds(plan: WorkoutPlan, fallbackLocation: string): number {
  const warmupSeconds = (plan.location ?? fallbackLocation) === "gym" ? 600 : 300;
  const timedTargets = new Map(plan.exercises.flatMap(row =>
    row.target?.kind === "timed" ? [[row.exercise_id, row.target.duration_sec] as const] : []));
  return buildExecutionTimingPreview(plan).reduce(
    (seconds, { step, durationSec }) => seconds + (timedTargets.get(step.exerciseId) ?? 45) + durationSec,
    warmupSeconds,
  );
}

export function previewShortWorkout(plan: WorkoutPlan, budget: ShortWorkoutBudget, fallbackLocation: string): ShortWorkoutPreview {
  const fullSeconds = estimateSeconds(plan, fallbackLocation);
  const budgetSeconds = budget * 60;
  if (fullSeconds <= budgetSeconds) return { kind: "full_fits", estimatedMinutes: Math.ceil(fullSeconds / 60) };

  const groupStarts = new Map((plan.groups ?? []).map(group => [group.exercise_ids[0], group.exercise_ids.length]));
  const rows = orderedExercises(plan);
  const blocks: Array<{ rows: typeof rows; sets: number }> = [];
  for (let index = 0; index < rows.length;) {
    const size = groupStarts.get(rows[index].exercise_id) ?? 1;
    blocks.push({ rows: rows.slice(index, index + size), sets: rows[index].target_sets });
    index += size;
  }

  let seconds = fullSeconds;
  let preview: ShortWorkoutPreview = { kind: "unavailable" };
  const evaluate = () => {
    const selection = {
      budget_minutes: budget,
      exercises: blocks.flatMap(block => block.rows.map(row => ({ exercise_id: row.exercise_id, target_sets: block.sets }))),
    };
    const shortened = applyShortWorkout(plan, selection);
    seconds = estimateSeconds(shortened, fallbackLocation);
    preview = { kind: "shortened", plan: shortened, selection, estimatedMinutes: Math.ceil(seconds / 60) };
  };
  // Keep the plan's exercise order. Trim sets from later blocks first, keeping
  // at least one set or round in every block before omitting a trailing block.
  const reverseBlocks = [...blocks].reverse();
  while (seconds > budgetSeconds && reverseBlocks.some(block => block.sets > 1)) {
    for (const block of reverseBlocks) {
      if (block.sets === 1) continue;
      block.sets -= 1;
      evaluate();
      if (seconds <= budgetSeconds) return preview;
    }
  }
  while (seconds > budgetSeconds && blocks.length > 1) {
    blocks.pop();
    evaluate();
  }
  return seconds <= budgetSeconds ? preview : { kind: "unavailable" };
}
