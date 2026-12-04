import { explicitWorkoutTargetSchema } from "./workoutTargetSchemas";
import { useUserStore } from "@/store/userStore";
import { z } from "zod";
import { executionPartSchema, setMethodSchema, workoutGroupSchema } from "./workoutExecutionSchemas";
import { readPolicyConfig, type ReadPolicy } from "./readPolicy";

import { apiClient } from "@/api/client";
import type {
  ExerciseProgress,
  Workout,
  WorkoutLoadHint,
  WorkoutPlan,
  WorkoutSet,
  WorkoutExecutionPart,
} from "@/types/workout";

export const workoutPlanSchema = z.object({
  execution_version: z.union([z.literal(1), z.literal(2)]).optional(),
  active_plan_revision: z.number().int().nonnegative().optional(),
  groups: z.array(workoutGroupSchema).max(10).optional(),
  customization_scopes: z.array(z.enum(["program_day", "occurrence"])).max(2).optional(),
  customization_revisions: z.record(z.string(), z.number().int().nonnegative()).optional(),
  title: z.string().nullable().optional(),
  workout_type: z.string().nullable().optional(),
  day_index: z.number().nullable().optional(),
  week_phase: z.string().nullable().optional(),
  week_in_cycle: z.number().nullable().optional(),
  week_label: z.string().nullable().optional(),
  week_rir: z.string().nullable().optional(),
  base_week_phase: z.string().nullable().optional(),
  load_adjustment: z.string().nullable().optional(),
  load_adjustment_label: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  equipment: z.array(z.string()).default([]),
  limitations: z.array(z.string()).default([]),
  exercises: z.array(z.object({
    exercise_id: z.string().uuid(),
    set_methods: z.array(setMethodSchema).max(20).optional(),
    order: z.number(),
    target_sets: z.number(),
    active_set_numbers: z.array(z.number().int().min(1).max(20)).min(1).max(20).nullish(),
    target_reps: z.string().nullable().optional(),
    target: explicitWorkoutTargetSchema.nullable().optional(),
    rest_sec: z.number().nullable().optional(),
    name_ru: z.string().nullable().optional(),
    suggested_weight: z.union([z.number(), z.string()]).nullable().optional(),
    original_exercise_id: z.string().uuid().nullable().optional(),
    weight_mode: z.enum(["total", "per_hand"]).nullable().optional(),
    note: z.string().nullable().optional(),
  })),
});

const setSchema = z.object({
  is_skipped: z.boolean().default(false),
  execution_kind: z.enum(["standard", "drop", "cluster"]).nullable().optional(),
  execution_revision: z.number().int().nonnegative().nullable().optional(),
  parts: z.array(executionPartSchema).max(8).default([]),
  id: z.string().uuid(),
  workout_id: z.string().uuid(),
  exercise_id: z.string().uuid(),
  set_number: z.number(),
  reps: z.number().nullable().optional(),
  weight: z.union([z.number(), z.string()]).nullable().optional(),
  weight_mode: z.enum(["total", "per_hand"]).nullable().optional(),
  is_completed: z.boolean(),
  rest_time_sec: z.number().nullable().optional(),
  duration_sec: z.number().nullable().optional(),
  note: z.string().nullable().optional(),
  machine_params: z.record(z.union([z.string(), z.number()])).nullable().optional(),
});

export const workoutSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  program_id: z.string().uuid().nullable().optional(),
  scheduled_date: z.string(),
  status: z.string(),
  ai_notes: z.string().nullable().optional(),
  rpe: z.number().nullable().optional(),
  started_at: z.string().nullable().optional(),
  completed_at: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  workout_type: z.string().nullable().optional(),
  plan: z.record(z.string(), z.unknown()).optional().default({}),
  duration_sec: z.number().nullable().optional(),
  sets: z.array(setSchema).default([]),
});

const scheduleOccurrenceSchema = z.object({
  original_date: z.string(),
  target_date: z.string(),
  start_time: z.string(),
  title: z.string(),
  program_id: z.string().uuid().nullable().optional(),
  day_index: z.number().nullable().optional(),
  status: z.enum(["scheduled", "moved", "missed", "completed", "cancelled", "paused"]),
  is_override: z.boolean(),
  is_assignment: z.boolean().default(false),
  can_reschedule: z.boolean(),
  reschedule_until: z.string().nullable().optional(),
  can_cancel: z.boolean().default(false),
  cancel_to: z.string().nullable().optional(),
});

export const scheduleOverviewSchema = z.object({
  requested_date: z.string(),
  current: scheduleOccurrenceSchema.nullable().optional(),
  next: scheduleOccurrenceSchema.nullable().optional(),
  last_completed_date: z.string().nullable().optional(),
});

const workoutLoadHintSchema = z.object({
  exercise_id: z.string().uuid(),
  weight: z.union([z.number(), z.string()]).nullable(),
  reps: z.number().int().nonnegative().nullable(),
  duration_sec: z.number().int().nonnegative().nullable(),
  weight_mode: z.enum(["total", "per_hand"]).nullable(),
  machine_params: z.record(z.union([z.string(), z.number()])).nullable(),
  rpe: z.number().int().min(1).max(10).nullable(),
  completed_date: z.string(),
  phase_loads: z.record(z.enum(["light", "medium", "heavy", "unknown"]), z.object({
    weight: z.union([z.number(), z.string()]).nullable(),
    reps: z.number().int().nonnegative().nullable(),
    duration_sec: z.number().int().nonnegative().nullable(),
    weight_mode: z.enum(["total", "per_hand"]).nullable(),
    machine_params: z.record(z.string(), z.union([z.string(), z.number()])).nullable(),
    rpe: z.number().int().min(1).max(10).nullable(),
    completed_date: z.string(),
  })).default({}),
});

const exerciseWeekPhaseSchema = z.enum(["light", "medium", "heavy", "unknown"]);
const decimalSchema = z
  .union([z.number(), z.string()])
  .transform(Number)
  .pipe(z.number().finite());
const nonnegativeDecimalSchema = decimalSchema.pipe(z.number().nonnegative());
const exerciseProgressSetSchema = z.object({
  set_number: z.number().int().positive(), weight: nonnegativeDecimalSchema.nullable(), total_weight: nonnegativeDecimalSchema.nullable(),
  reps: z.number().int().positive().nullable(), weight_mode: z.enum(["total", "per_hand"]).nullable(),
  execution_kind: z.enum(["standard", "drop", "cluster"]).default("standard"),
  execution_revision: z.number().int().nonnegative().default(0), is_completed: z.boolean().default(true),
  parts: z.array(executionPartSchema).max(8).default([]),
});
const exerciseProgressSchema = z.object({
  exercise_id: z.string().uuid(),
  period_start: z.string(),
  period_end: z.string(),
  points: z.array(z.object({
    date: z.string(),
    weight: nonnegativeDecimalSchema,
    total_weight: nonnegativeDecimalSchema,
    reps: z.number().int().positive(),
    estimated_1rm: nonnegativeDecimalSchema,
    weight_mode: z.enum(["total", "per_hand"]).nullable(),
    phase: exerciseWeekPhaseSchema,
  })).max(366),
  summary: z.object({
    total_weight: z.object({ latest: nonnegativeDecimalSchema.nullable(), best: nonnegativeDecimalSchema.nullable(), change: decimalSchema.nullable() }),
    estimated_1rm: z.object({ latest: nonnegativeDecimalSchema.nullable(), best: nonnegativeDecimalSchema.nullable(), change: decimalSchema.nullable() }),
  }),
  diary: z.array(z.object({
    workout_id: z.string().uuid(),
    date: z.string(),
    phase: exerciseWeekPhaseSchema,
    sets: z.array(exerciseProgressSetSchema),
  })).max(25),
  next_diary_cursor: z.string().nullable(),
});

const workoutScheduleSettingsSchema = z.object({
  version: z.literal(1),
  revision: z.number().int().positive().default(1),
  days: z.array(z.number().int().min(0).max(6)).max(7),
  start_time: z.string(),
  effective_from: z.string().nullable().optional(),
});

const workoutScheduleReplacementPreviewSchema = z.object({
  schedule_revision: z.number().int().positive(),
  source_weekday: z.number().int().min(0).max(6),
  target_weekday: z.number().int().min(0).max(6),
  effective_from: z.string(),
  previous_days: z.array(z.number().int().min(0).max(6)),
  new_days: z.array(z.number().int().min(0).max(6)),
  start_time: z.string(),
  upcoming_dates: z.array(z.string()).max(3),
  moves_current_occurrence: z.boolean(),
  conflict: z.literal("target_already_scheduled").nullable(),
  requires_conflict_resolution: z.boolean(),
  warning: z.string().nullable(),
});

const workoutReschedulePreviewSchema = z.object({
  original_date: z.string(),
  target_date: z.string(),
  week_start: z.string(),
  week_end: z.string(),
  can_reschedule: z.boolean(),
  conflict: z.literal("target_already_scheduled").nullable(),
  conflicting_original_date: z.string().nullable(),
  suggested_displaced_date: z.string().nullable(),
  warning: z.string().nullable(),
});

const workoutAssignmentPreviewSchema = z.object({
  source_original_date: z.string(),
  source_target_date: z.string(),
  target_date: z.string(),
  min_date: z.string(),
  max_date: z.string(),
  title: z.string(),
  can_assign: z.boolean(),
  conflict: z.literal("target_already_scheduled").nullable(),
  warning: z.string().nullable(),
});

const personalRegularitySchema = z.object({
  period_start: z.string(),
  period_end: z.string(),
  has_schedule: z.boolean(),
  completed: z.number().int().nonnegative(),
  planned: z.number().int().nonnegative(),
  rescheduled_completed: z.number().int().nonnegative(),
  cancelled: z.number().int().nonnegative(),
  paused: z.number().int().nonnegative().default(0),
  missed: z.number().int().nonnegative(),
  completion_pct: z.number().min(0).max(100).nullable(),
});

const illnessPauseSchema = z.object({
  active: z.boolean(),
  started_on: z.string().nullable(),
  recovery_choice_pending: z.boolean(),
  recovery_light_week_active: z.boolean(),
});

export type WorkoutScheduleOccurrence = z.infer<typeof scheduleOccurrenceSchema>;
export type WorkoutScheduleOverview = z.infer<typeof scheduleOverviewSchema>;
export type WorkoutScheduleSettings = z.infer<typeof workoutScheduleSettingsSchema>;
export type WorkoutScheduleReplacementPreview = z.infer<typeof workoutScheduleReplacementPreviewSchema>;
export type WorkoutReschedulePreview = z.infer<typeof workoutReschedulePreviewSchema>;
export type WorkoutAssignmentPreview = z.infer<typeof workoutAssignmentPreviewSchema>;
export type PersonalRegularity = z.infer<typeof personalRegularitySchema>;
export type IllnessPause = z.infer<typeof illnessPauseSchema>;

function mapSet(item: z.infer<typeof setSchema>): WorkoutSet {
  return {
    ...(item.is_skipped ? { is_skipped: true } : {}),
    execution_kind: item.execution_kind ?? "standard",
    execution_revision: item.execution_revision ?? 0,
    parts: item.parts,
    id: item.id,
    workout_id: item.workout_id,
    exercise_id: item.exercise_id,
    set_number: item.set_number,
    reps: item.reps ?? null,
    weight: item.weight == null ? null : Number(item.weight),
    weight_mode: item.weight_mode ?? null,
    is_completed: item.is_completed,
    rest_time_sec: item.rest_time_sec ?? null,
    duration_sec: item.duration_sec ?? null,
    note: item.note ?? null,
    machine_params: item.machine_params ?? null,
  };
}

export function mapWorkout(item: z.infer<typeof workoutSchema>): Workout {
  if (item.plan.execution_version != null && item.plan.execution_version !== 1 && item.plan.execution_version !== 2)
    throw new Error("Обновите приложение, чтобы открыть сохранённую тренировку. Данные сохранены");
  return {
    id: item.id,
    user_id: item.user_id,
    program_id: item.program_id ?? null,
    scheduled_date: item.scheduled_date,
    status: item.status,
    ai_notes: item.ai_notes ?? null,
    rpe: item.rpe ?? null,
    started_at: item.started_at ?? null,
    completed_at: item.completed_at ?? null,
    title: item.title ?? null,
    workout_type: item.workout_type ?? null,
    plan: item.plan.execution_version === 2 ? workoutPlanSchema.parse(item.plan) as Workout["plan"] : (item.plan as Workout["plan"]) ?? {},
    duration_sec: item.duration_sec ?? null,
    sets: item.sets.map(mapSet),
  };
}

const workoutRequestsInFlight = new Map<string, Promise<Workout>>();
const recentWorkoutResponses = new Map<string, { workout: Workout; expiresAt: number }>();
const WORKOUT_RESPONSE_GRACE_MS = 5_000;
const workoutResponseRevisions = new Map<string, number>();
const workoutResponseKey = (id: string, owner = useUserStore.getState().user?.id) => `${owner ?? ""}:${id}`;

export function invalidateWorkoutResponse(workoutId: string): void {
  const key = workoutResponseKey(workoutId);
  recentWorkoutResponses.delete(key);
  workoutRequestsInFlight.delete(key);
  workoutResponseRevisions.set(key, (workoutResponseRevisions.get(key) ?? 0) + 1);
}

export async function createWorkout(input: {
  preparation?: import("@/types/workout").WorkoutPreparationStamp | null;
  shortWorkout?: import("@/utils/shortWorkout").ShortWorkoutSelection;
  weekPhase?: "light" | "medium" | "heavy" | null;
  cycleReadiness?: "normal" | "caution" | "reduce" | "rest" | null;
  executionVersion?: 1 | 2;
  clientWorkoutId?: string | null;
  scheduledDate: string;
  exerciseIds?: string[];
  programId?: string | null;
  dayIndex?: number | null;
  title?: string | null;
  workoutType?: string | null;
  setsPerExercise?: number;
  plan?: WorkoutPlan | null;
}): Promise<Workout> {
  const { data } = await apiClient.post("/workouts", {
    preparation: input.preparation ?? null,
    ...(input.shortWorkout ? { short_workout: input.shortWorkout } : {}),
    week_phase: input.weekPhase ?? null,
    cycle_readiness: input.cycleReadiness ?? null,
    execution_version: input.executionVersion ?? 2,
    client_workout_id: input.clientWorkoutId ?? null,
    scheduled_date: input.scheduledDate,
    exercise_ids: input.exerciseIds ?? [],
    program_id: input.programId ?? null,
    day_index: input.dayIndex ?? null,
    title: input.title ?? null,
    workout_type: input.workoutType ?? null,
    sets_per_exercise: input.setsPerExercise ?? 3,
    plan: input.plan ?? null,
  });
  return mapWorkout(workoutSchema.parse(data));
}

export function fetchWorkout(workoutId: string): Promise<Workout> {
  const owner = useUserStore.getState().user?.id;
  const key = workoutResponseKey(workoutId, owner);
  const revision = workoutResponseRevisions.get(key) ?? 0;
  const cached = recentWorkoutResponses.get(key);
  if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.workout);
  if (cached) recentWorkoutResponses.delete(key);

  const existing = workoutRequestsInFlight.get(key);
  if (existing) return existing;

  const request = apiClient
    .get(`/workouts/${workoutId}`)
    .then(({ data }) => {
      if (useUserStore.getState().user?.id !== owner) throw new Error("Аккаунт изменился. Откройте тренировку снова");
      if ((workoutResponseRevisions.get(key) ?? 0) !== revision) throw new Error("Запись тренировки изменилась. Откройте её снова");
      const workout = mapWorkout(workoutSchema.parse(data));
      if (owner && workout.user_id !== owner) throw new Error("Не удалось проверить владельца тренировки");
      recentWorkoutResponses.set(key, {
        workout,
        expiresAt: Date.now() + WORKOUT_RESPONSE_GRACE_MS,
      });
      return workout;
    })
    .finally(() => { if (workoutRequestsInFlight.get(key) === request) workoutRequestsInFlight.delete(key); });
  workoutRequestsInFlight.set(key, request);
  return request;
}

export async function updateWorkoutPlan(input: {
  workoutId: string;
  plan: WorkoutPlan;
}): Promise<Workout> {
  invalidateWorkoutResponse(input.workoutId);
  const { data } = await apiClient.put(`/workouts/${input.workoutId}/plan`, input.plan);
  return mapWorkout(workoutSchema.parse(data));
}

export async function addWorkoutSet(input: {
  executionVersion?: 1 | 2;
  activePlanRevision?: number;
  executionKind?: "standard" | "drop" | "cluster";
  baseExecutionRevision?: number;
  clientOperationId?: string;
  parts?: WorkoutExecutionPart[];
  workoutId: string;
  exerciseId: string;
  setNumber: number;
  reps?: number | null;
  weight?: number | null;
  weightMode?: "total" | "per_hand" | null;
  restTimeSec?: number | null;
  durationSec?: number | null;
  note?: string | null;
  machineParams?: Record<string, string | number> | null;
  isCompleted?: boolean;
  isSkipped?: boolean;
}): Promise<WorkoutSet> {
  invalidateWorkoutResponse(input.workoutId);
  const { data } = await apiClient.post(`/workouts/${input.workoutId}/sets`, {
    ...(input.executionVersion === 2 ? {
      is_skipped: input.isSkipped ?? false, execution_version: 2, execution_kind: input.executionKind ?? "standard",
      base_execution_revision: input.baseExecutionRevision, client_operation_id: input.clientOperationId,
      ...(input.activePlanRevision != null ? { active_plan_revision: input.activePlanRevision } : {}),
      parts: input.parts ?? [],
    } : {}),
    exercise_id: input.exerciseId,
    set_number: input.setNumber,
    reps: input.reps ?? null,
    weight: input.weight ?? null,
    weight_mode: input.weightMode ?? null,
    rest_time_sec: input.restTimeSec ?? null,
    duration_sec: input.durationSec ?? null,
    note: input.note ?? null,
    machine_params: input.machineParams ?? null,
    is_completed: input.isCompleted ?? false,
  });
  return mapSet(setSchema.parse(data));
}

export async function completeWorkout(input: {
  executionVersion?: 1 | 2;
  activePlanRevision?: number;
  workoutId: string;
  completedAt?: string;
  durationSec?: number;
  rpe?: number | null;
  aiNotes?: string | null;
}): Promise<Workout> {
  invalidateWorkoutResponse(input.workoutId);
  const { data } = await apiClient.put(`/workouts/${input.workoutId}/complete`, {
    ...(input.executionVersion ? { execution_version: input.executionVersion } : {}),
    ...(input.activePlanRevision != null ? { active_plan_revision: input.activePlanRevision } : {}),
    ...(input.completedAt !== undefined ? { completed_at: input.completedAt, duration_sec: input.durationSec } : {}),
    rpe: input.rpe ?? null,
    ai_notes: input.aiNotes ?? null,
  });
  return mapWorkout(workoutSchema.parse(data));
}

export async function updateWorkout(input: {
  workoutId: string;
  rpe: number | null;
  aiNotes: string | null;
}): Promise<Workout> {
  invalidateWorkoutResponse(input.workoutId);
  const { data } = await apiClient.patch(`/workouts/${input.workoutId}`, {
    rpe: input.rpe,
    ai_notes: input.aiNotes,
  });
  return mapWorkout(workoutSchema.parse(data));
}

export async function deleteWorkout(workoutId: string): Promise<void> {
  invalidateWorkoutResponse(workoutId);
  await apiClient.delete(`/workouts/${workoutId}`);
}

export type WorkoutHistoryQuery = {
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
  readPolicy?: ReadPolicy;
};
export async function fetchWorkoutHistory(options: WorkoutHistoryQuery = {}): Promise<Workout[]> {
  return (await fetchWorkoutHistoryPage(options)).items;
}
export async function fetchWorkoutHistoryPage(options: WorkoutHistoryQuery = {}): Promise<{ items: Workout[]; total: number }> {
  const { data } = await apiClient.get("/workouts/history", {
    ...readPolicyConfig(options.readPolicy),
    params: {
      date_from: options.dateFrom,
      date_to: options.dateTo,
      limit: options.limit ?? 100,
      offset: options.offset ?? 0,
    },
  });
  const parsed = z
    .object({
      items: z.array(workoutSchema),
      total: z.number().int().nonnegative(),
    })
    .parse(data);
  return { items: parsed.items.map(mapWorkout), total: parsed.total };
}

export async function fetchWorkoutSchedule(day?: string, policy?: ReadPolicy): Promise<WorkoutScheduleOverview> {
  const { data } = await apiClient.get("/workouts/schedule/overview", {
    ...readPolicyConfig(policy),
    params: day ? { day } : undefined,
  });
  return scheduleOverviewSchema.parse(data);
}

type OccurrenceIdentity = Pick<WorkoutScheduleOccurrence, "program_id" | "day_index">;

function expectedOccurrence(identity?: OccurrenceIdentity) {
  return identity?.program_id && identity.day_index
    ? { expected_program_id: identity.program_id, expected_day_index: identity.day_index }
    : {};
}

export async function rescheduleWorkout(input: {
  originalDate: string;
  targetDate: string;
  targetTime: string;
  conflictResolution?: "move_existing" | "cancel_existing" | null;
  idempotencyKey?: string;
  occurrence?: OccurrenceIdentity;
}): Promise<WorkoutScheduleOverview> {
  const { data } = await apiClient.post("/workouts/schedule/reschedule", {
    original_date: input.originalDate,
    target_date: input.targetDate,
    target_time: input.targetTime,
    conflict_resolution: input.conflictResolution ?? null,
    idempotency_key: input.idempotencyKey,
    ...expectedOccurrence(input.occurrence),
  });
  return scheduleOverviewSchema.parse(data);
}

export async function previewWorkoutReschedule(input: {
  originalDate: string;
  targetDate: string;
}): Promise<WorkoutReschedulePreview> {
  const { data } = await apiClient.post("/workouts/schedule/reschedule/preview", {
    original_date: input.originalDate,
    target_date: input.targetDate,
  });
  return workoutReschedulePreviewSchema.parse(data);
}

export async function previewWorkoutAssignment(input: {
  sourceOriginalDate: string;
  sourceTargetDate: string;
  targetDate: string;
}): Promise<WorkoutAssignmentPreview> {
  const { data } = await apiClient.post("/workouts/schedule/assignment/preview", {
    source_original_date: input.sourceOriginalDate,
    source_target_date: input.sourceTargetDate,
    target_date: input.targetDate,
  });
  return workoutAssignmentPreviewSchema.parse(data);
}

export async function assignWorkoutOccurrence(input: {
  sourceOriginalDate: string;
  sourceTargetDate: string;
  targetDate: string;
  targetTime: string;
  occurrence?: OccurrenceIdentity;
}): Promise<WorkoutScheduleOverview> {
  const { data } = await apiClient.post("/workouts/schedule/assignment", {
    source_original_date: input.sourceOriginalDate,
    source_target_date: input.sourceTargetDate,
    target_date: input.targetDate,
    target_time: input.targetTime,
    ...expectedOccurrence(input.occurrence),
  });
  return scheduleOverviewSchema.parse(data);
}

export async function fetchExerciseProgress(
  exerciseId: string,
  options: { periodDays?: number; phase?: "all" | "light" | "medium" | "heavy"; diaryLimit?: number; diaryCursor?: string | null } = {},
): Promise<ExerciseProgress> {
  const { data } = await apiClient.get(`/workouts/exercises/${exerciseId}/progress`, {
    params: {
      execution_version: 2,
      period_days: options.periodDays ?? 365,
      phase: options.phase ?? "all",
      diary_limit: options.diaryLimit ?? 1,
      ...(options.diaryCursor ? { diary_cursor: options.diaryCursor } : {}),
    },
  });
  const parsed = exerciseProgressSchema.parse(data);
  return {
    exerciseId: parsed.exercise_id,
    periodStart: parsed.period_start,
    periodEnd: parsed.period_end,
    points: parsed.points.map((point) => ({
      date: point.date,
      weight: point.weight,
      totalWeight: point.total_weight,
      reps: point.reps,
      estimated1rm: point.estimated_1rm,
      weightMode: point.weight_mode,
      phase: point.phase,
    })),
    diary: parsed.diary.map((item) => ({
      workoutId: item.workout_id,
      date: item.date,
      phase: item.phase,
      sets: item.sets.map((set) => ({
        setNumber: set.set_number,
        weight: set.weight,
        totalWeight: set.total_weight,
        reps: set.reps,
        weightMode: set.weight_mode,
        ...(set.execution_kind !== "standard" || set.parts.length ? { executionKind: set.execution_kind,
          executionRevision: set.execution_revision, isCompleted: set.is_completed, parts: set.parts } : {}),
      })),
    })),
    nextDiaryCursor: parsed.next_diary_cursor,
  };
}

export async function fetchWorkoutLoadHints(exerciseIds: string[]): Promise<WorkoutLoadHint[]> {
  const uniqueIds = [...new Set(exerciseIds)].slice(0, 100);
  if (!uniqueIds.length) return [];
  const { data } = await apiClient.post("/workouts/load-hints", {
    exercise_ids: uniqueIds,
  });
  const parsed = z.object({ items: z.array(workoutLoadHintSchema) }).parse(data);
  return parsed.items.map((item) => ({
    exerciseId: item.exercise_id,
    lastWeight: item.weight == null ? 0 : Number(item.weight),
    lastReps: item.reps ?? 0,
    lastDate: item.completed_date,
    lastDurationSec: item.duration_sec,
    lastWeightMode: item.weight_mode,
    lastMachineParams: item.machine_params,
    lastRpe: item.rpe,
    phaseLoads: Object.fromEntries(Object.entries(item.phase_loads).map(([phase, load]) => [phase, {
      weight: load.weight == null ? 0 : Number(load.weight),
      reps: load.reps ?? 0,
      date: load.completed_date,
      durationSec: load.duration_sec,
      weightMode: load.weight_mode,
      machineParams: load.machine_params,
      rpe: load.rpe,
    }])),
  }));
}

export async function fetchWorkoutScheduleSettings(): Promise<WorkoutScheduleSettings> {
  const { data } = await apiClient.get("/workouts/schedule/settings");
  return workoutScheduleSettingsSchema.parse(data);
}

export async function saveWorkoutScheduleSettings(input: {
  days: number[];
  startTime: string;
}): Promise<WorkoutScheduleSettings> {
  const { data } = await apiClient.put("/workouts/schedule/settings", {
    days: input.days,
    start_time: input.startTime,
  });
  return workoutScheduleSettingsSchema.parse(data);
}

export type WorkoutScheduleReplacementInput = {
  originalDate: string;
  targetDate: string;
  targetTime: string;
  effectiveScope: "current_week" | "next_week";
  conflictResolution?: "reduce" | null;
};

export async function previewWorkoutScheduleReplacement(
  input: WorkoutScheduleReplacementInput,
): Promise<WorkoutScheduleReplacementPreview> {
  const { data } = await apiClient.post("/workouts/schedule/replacement/preview", {
    original_date: input.originalDate,
    target_date: input.targetDate,
    target_time: input.targetTime,
    effective_scope: input.effectiveScope,
    conflict_resolution: input.conflictResolution ?? null,
  });
  return workoutScheduleReplacementPreviewSchema.parse(data);
}

export async function replaceWorkoutScheduleDay(
  input: WorkoutScheduleReplacementInput & {
    expectedRevision: number;
    idempotencyKey: string;
  },
): Promise<{ settings: WorkoutScheduleSettings; overview: WorkoutScheduleOverview; applied: boolean }> {
  const { data } = await apiClient.post("/workouts/schedule/replacement", {
    original_date: input.originalDate,
    target_date: input.targetDate,
    target_time: input.targetTime,
    effective_scope: input.effectiveScope,
    conflict_resolution: input.conflictResolution ?? null,
    expected_revision: input.expectedRevision,
    idempotency_key: input.idempotencyKey,
  });
  const parsed = z.object({
    settings: workoutScheduleSettingsSchema,
    overview: scheduleOverviewSchema,
    applied: z.boolean(),
  }).parse(data);
  return parsed;
}

export async function fetchPersonalRegularity(days = 28, policy?: ReadPolicy): Promise<PersonalRegularity> {
  const { data } = await apiClient.get("/workouts/regularity", { params: { days }, ...readPolicyConfig(policy) });
  return personalRegularitySchema.parse(data);
}

export async function fetchIllnessPause(policy?: ReadPolicy): Promise<IllnessPause> {
  const { data } = await apiClient.get("/workouts/illness", readPolicyConfig(policy));
  return illnessPauseSchema.parse(data);
}

export async function startIllnessPause(): Promise<IllnessPause> {
  const { data } = await apiClient.post("/workouts/illness/start");
  return illnessPauseSchema.parse(data);
}

export async function endIllnessPause(): Promise<IllnessPause> {
  const { data } = await apiClient.post("/workouts/illness/end");
  return illnessPauseSchema.parse(data);
}

export async function chooseIllnessRecovery(
  choice: "light_week" | "normal",
): Promise<IllnessPause> {
  const { data } = await apiClient.post("/workouts/illness/recovery", { choice });
  return illnessPauseSchema.parse(data);
}

export async function cancelScheduledWorkout(scheduledDate: string, occurrence?: OccurrenceIdentity): Promise<WorkoutScheduleOverview> {
  const { data } = await apiClient.post("/workouts/schedule/cancel", {
    scheduled_date: scheduledDate,
    ...expectedOccurrence(occurrence),
  });
  return scheduleOverviewSchema.parse(data);
}

export type PlannedWorkoutPlanInput = {
  cycleReadiness?: "normal" | "caution" | "reduce" | "rest";
  programId: string;
  scheduledDate: string;
  dayIndex: number;
  includeSavedOverride?: boolean;
  includePersonalOverride?: boolean;
  weekPhase?: "light" | "medium" | "heavy" | null;
};

export async function fetchPlannedWorkoutPlan(
  input: PlannedWorkoutPlanInput,
): Promise<WorkoutPlan> {
  const { data } = await apiClient.get("/workouts/planned-plan", {
    params: {
      ...(input.includeSavedOverride === false ? { include_saved_override: false } : {}),
      ...(input.includePersonalOverride === false ? { include_personal_override: false } : {}),
      ...(input.cycleReadiness ? { cycle_readiness: input.cycleReadiness } : {}),
      program_id: input.programId,
      scheduled_date: input.scheduledDate,
      day_index: input.dayIndex,
      week_phase: input.weekPhase ?? undefined,
    },
  });
  return workoutPlanSchema.parse(data) as WorkoutPlan;
}

export async function savePlannedWorkoutPlan(
  input: PlannedWorkoutPlanInput & {
    replacements: Array<{ fromExerciseId: string; toExerciseId: string }>;
  },
): Promise<WorkoutPlan> {
  const { data } = await apiClient.put("/workouts/planned-plan", {
    program_id: input.programId,
    scheduled_date: input.scheduledDate,
    day_index: input.dayIndex,
    week_phase: input.weekPhase ?? null,
    replacements: input.replacements.map((item) => ({
      from_exercise_id: item.fromExerciseId,
      to_exercise_id: item.toExerciseId,
    })),
  });
  return workoutPlanSchema.parse(data) as WorkoutPlan;
}
