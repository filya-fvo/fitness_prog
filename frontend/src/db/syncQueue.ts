import { workoutSyncError } from "@/utils/workoutSyncErrors";
import { reconcilePreparedCreate, orderWorkoutQueue } from "./preparedWorkoutStart";
import { toast } from "@/store/toastStore";
import { syncWorkoutPreparation } from "./workoutCustomization";
import { mergeExecutionWorkoutMetadata, preserveLocalWorkoutWarmup } from "@/utils/workoutExecutionState";
/**
 * Background sync queue — Sprint 3+.
 * Flushes offline workout mutations when the network is back.
 * Keeps clientWorkoutId stable and remaps server ids into the live store.
 */
import axios from "axios";

import {
  deleteBodyMeasurement,
  saveBodyMeasurement,
  type BodyMeasurement,
  type BodyMeasurementField,
} from "@/api/bodyMeasurements";
import { addWorkoutSet, completeWorkout, createWorkout, deleteWorkout, updateWorkoutPlan } from "@/api/workouts";
import { updateMyProfile } from "@/api/users";
import {
  measurementDateFromQueueItem,
  putCachedBodyMeasurement,
  removeCachedBodyMeasurement,
} from "@/db/bodyMeasurements";
import {
  mergeProfileUpdates,
  type ProfileUpdatePayload,
} from "@/db/profileUpdate";
import { db, type SyncQueueItem } from "@/db/schema";
import { retryPendingActivity } from "@/lib/checkinSync";
import { legacyCompletionTiming } from "@/utils/workoutCompletion";
import { syncItemBelongsToUser, workoutsForUser } from "@/db/userScope";
import { useUserStore } from "@/store/userStore";
import { useWorkoutStore } from "@/store/workoutStore";
import type { LocalSetDraft, Workout, WorkoutPlan } from "@/types/workout";

function newId(): string {
  return crypto.randomUUID();
}

type IdRemapListener = (clientId: string, serverId: string) => void;
const remapListeners = new Set<IdRemapListener>();

export function onWorkoutIdRemap(listener: IdRemapListener): () => void {
  remapListeners.add(listener);
  return () => remapListeners.delete(listener);
}

function notifyRemap(clientId: string, serverId: string): void {
  const state = useWorkoutStore.getState();
  if (state.clientWorkoutId === clientId || state.activeWorkout?.id === clientId) {
    state.remapWorkoutId(serverId);
  }
  for (const listener of remapListeners) {
    listener(clientId, serverId);
  }
}

export async function enqueueSync(
  item: Omit<
    SyncQueueItem,
    "id" | "ownerUserId" | "createdAt" | "attempts" | "lastError"
  > & { ownerUserId?: string },
): Promise<void> {
  const ownerUserId = requireOwnerUserId(item.ownerUserId);
  await db.syncQueue.add({
    ...item,
    id: newId(),
    ownerUserId,
    createdAt: Date.now(),
    attempts: 0,
    lastError: null,
  });
}

const MAX_SYNC_ATTEMPTS = 5;

function currentOwnerUserId(): string | null {
  return (
    useUserStore.getState().user?.id ??
    useWorkoutStore.getState().activeWorkout?.user_id ??
    null
  );
}

function requireOwnerUserId(explicit?: string | null): string {
  const ownerUserId = explicit || currentOwnerUserId();
  if (!ownerUserId) throw new Error("Cannot persist offline data without an authenticated user");
  return ownerUserId;
}

function profileDraftKey(ownerUserId: string): string {
  return `fitness_profile_draft_v2:${ownerUserId}`;
}

export function readQueuedProfileUpdateDraft(ownerUserId: string): ProfileUpdatePayload | null {
  try {
    const raw = localStorage.getItem(profileDraftKey(ownerUserId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? parsed as ProfileUpdatePayload : null;
  } catch {
    return null;
  }
}

export async function getPendingCount(ownerUserId?: string): Promise<number> {
  const owner = ownerUserId || currentOwnerUserId();
  if (!owner) return 0;
  return db.syncQueue.where("ownerUserId").equals(owner).count();
}

/** Explicit recovery action. Never call automatically: queued workout data belongs to the user. */
export async function dropFailedSyncItems(maxAttempts = MAX_SYNC_ATTEMPTS): Promise<number> {
  const owner = currentOwnerUserId();
  if (!owner) return 0;
  const items = await db.syncQueue.where("ownerUserId").equals(owner).toArray();
  let removed = 0;
  for (const item of items) {
    if (item.type !== "customize_workout" && (item.attempts || 0) >= maxAttempts) {
      await db.syncQueue.delete(item.id);
      removed += 1;
    }
  }
  return removed;
}

export async function clearSyncQueue(): Promise<number> {
  const owner = currentOwnerUserId();
  if (!owner) return 0;
  const items = (await db.syncQueue.where("ownerUserId").equals(owner).toArray()).filter(item => item.type !== "customize_workout");
  const n = items.length;
  const measurementDates = items
    .map(measurementDateFromQueueItem)
    .filter((date): date is string => Boolean(date));
  await db.transaction("rw", db.syncQueue, db.bodyMeasurements, async () => {
    await db.syncQueue.bulkDelete(items.map((item) => item.id));
    await db.bodyMeasurements.bulkDelete(
      measurementDates.map((date) => `${owner}:${date}`),
    );
  });
  localStorage.removeItem(profileDraftKey(owner));
  return n;
}

type BodyMeasurementValues = Partial<Record<BodyMeasurementField, number | null>> & {
  note?: string | null;
};

async function replaceQueuedMeasurement(
  ownerUserId: string,
  date: string,
  type: "upsert_measurement" | "delete_measurement",
  payload: Record<string, unknown>,
): Promise<void> {
  const existing = await db.syncQueue
    .where("ownerUserId")
    .equals(ownerUserId)
    .and((item) => measurementDateFromQueueItem(item) === date)
    .primaryKeys();
  if (existing.length) await db.syncQueue.bulkDelete(existing);
  await enqueueSync({
    ownerUserId,
    type,
    clientWorkoutId: `measurement:${date}`,
    payload: { date, ...payload },
  });
}

export async function enqueueBodyMeasurementUpsert(
  date: string,
  values: BodyMeasurementValues,
  ownerUserId?: string,
): Promise<BodyMeasurement> {
  const owner = requireOwnerUserId(ownerUserId);
  const measurement: BodyMeasurement = { date, ...values, sources: {} };
  await db.transaction("rw", db.syncQueue, db.bodyMeasurements, async () => {
    await replaceQueuedMeasurement(owner, date, "upsert_measurement", { values });
    await putCachedBodyMeasurement(owner, measurement);
  });
  return measurement;
}

export async function enqueueBodyMeasurementDelete(
  date: string,
  ownerUserId?: string,
): Promise<void> {
  const owner = requireOwnerUserId(ownerUserId);
  await db.transaction("rw", db.syncQueue, db.bodyMeasurements, async () => {
    await replaceQueuedMeasurement(owner, date, "delete_measurement", {});
    await removeCachedBodyMeasurement(owner, date);
  });
}

export async function clearQueuedBodyMeasurement(
  date: string,
  ownerUserId?: string,
): Promise<void> {
  const owner = requireOwnerUserId(ownerUserId);
  const existing = await db.syncQueue
    .where("ownerUserId")
    .equals(owner)
    .and((item) => measurementDateFromQueueItem(item) === date)
    .primaryKeys();
  if (existing.length) await db.syncQueue.bulkDelete(existing);
}

/** Clear all local workout state after an explicit admin reset of the current user. */
export async function clearLocalWorkoutData(): Promise<void> {
  const owner = requireOwnerUserId();
  await db.transaction(
    "rw",
    db.workouts,
    db.sessions,
    db.syncQueue,
    db.workoutIdMap,
    db.meta,
    async () => {
      await Promise.all([
        db.workouts.where("user_id").equals(owner).delete(),
        db.sessions.where("ownerUserId").equals(owner).delete(),
        db.syncQueue
          .where("ownerUserId")
          .equals(owner)
          .and((item) => !["update_profile", "upsert_measurement", "delete_measurement"].includes(item.type))
          .delete(),
        db.workoutIdMap.where("ownerUserId").equals(owner).delete(),
        db.meta.delete("workouts_cached_at"),
      ]);
    },
  );
  localStorage.removeItem(profileDraftKey(owner));
  useWorkoutStore.getState().resetSession();
}

export async function peekSyncQueue(): Promise<
  Array<{ id: string; type: string; attempts: number; lastError: string | null }>
> {
  const owner = currentOwnerUserId();
  if (!owner) return [];
  const items = await db.syncQueue.where("ownerUserId").equals(owner).sortBy("createdAt");
  return items.map((i) => ({
    id: i.id,
    type: i.type,
    attempts: i.attempts,
    lastError: i.lastError,
  }));
}

export async function resolveServerWorkoutId(
  clientWorkoutId: string,
  ownerUserId?: string,
): Promise<string> {
  const owner = requireOwnerUserId(ownerUserId);
  const mapped = await db.workoutIdMap.get(clientWorkoutId);
  if (mapped?.serverId && mapped.ownerUserId === owner) {
    return mapped.serverId;
  }
  return clientWorkoutId;
}

export async function rememberWorkoutId(
  clientId: string,
  serverId: string,
  ownerUserId?: string,
): Promise<void> {
  const owner = requireOwnerUserId(ownerUserId);
  await db.workoutIdMap.put({
    clientId,
    ownerUserId: owner,
    serverId,
    updatedAt: Date.now(),
  });
  if (clientId !== serverId) {
    notifyRemap(clientId, serverId);
  }
}

export async function cacheExercises(items: import("@/types/workout").Exercise[]): Promise<void> {
  await db.transaction("rw", db.exercises, db.meta, async () => {
    await db.exercises.clear();
    if (items.length) {
      await db.exercises.bulkPut(items);
    }
    await db.meta.put({
      key: "exercises_cached_at",
      value: new Date().toISOString(),
      updatedAt: Date.now(),
    });
  });
}

export async function readCachedExercises(): Promise<import("@/types/workout").Exercise[]> {
  return db.exercises.toArray();
}

export async function cacheWorkouts(items: Workout[]): Promise<void> {
  await db.transaction("rw", db.workouts, db.meta, async () => {
    const ownerIds = [...new Set(items.map((item) => item.user_id))];
    const currentOwner = currentOwnerUserId();
    if (!ownerIds.length && currentOwner) ownerIds.push(currentOwner);
    for (const ownerId of ownerIds) {
      await db.workouts.where("user_id").equals(ownerId).delete();
    }
    for (const item of items) {
      await db.workouts.put(item);
    }
    await db.meta.put({
      key: "workouts_cached_at",
      value: new Date().toISOString(),
      updatedAt: Date.now(),
    });
  });
}

export async function readCachedWorkouts(ownerUserId?: string): Promise<Workout[]> {
  const owner = ownerUserId || currentOwnerUserId();
  if (!owner) return [];
  return workoutsForUser(await db.workouts.where("user_id").equals(owner).toArray(), owner);
}

/** FREE-safe cache view: unfinished sessions plus outcomes from the current local day. */
export async function readOperationalCachedWorkouts(
  localDay: string,
  ownerUserId?: string,
): Promise<Workout[]> {
  const owner = ownerUserId || currentOwnerUserId();
  if (!owner) return [];
  const items = await db.workouts
    .where("user_id")
    .equals(owner)
    .filter((workout) =>
      !["completed", "skipped"].includes(workout.status) || workout.scheduled_date === localDay,
    )
    .toArray();
  return workoutsForUser(items, owner);
}

export async function cacheWorkout(item: Workout): Promise<void> {
  const owner = useUserStore.getState().user?.id;
  const check = () => { if (!owner || item.user_id !== owner || useUserStore.getState().user?.id !== owner) throw new Error("Аккаунт изменился во время сохранения дневника"); };
  check();
  await db.transaction("rw", db.workouts, async () => { check(); await db.workouts.put(item); check(); });
}

export async function removeCachedWorkout(workoutId: string): Promise<void> {
  const owner = useUserStore.getState().user?.id;
  const check = () => { if (!owner || useUserStore.getState().user?.id !== owner) throw new Error("Аккаунт изменился во время обновления дневника"); };
  check();
  await db.transaction("rw", db.workouts, async () => {
    check(); const saved = await db.workouts.get(workoutId);
    if (saved && saved.user_id !== owner) throw new Error("Тренировка принадлежит другому аккаунту");
    await db.workouts.delete(workoutId); check();
  });
}

export async function saveLocalSession(input: {
  clientId: string;
  serverId: string | null;
  workout: Workout;
  drafts: LocalSetDraft[];
  currentExerciseIndex?: number;
  syncPlan?: WorkoutPlan;
}): Promise<void> {
  const ownerUserId = requireOwnerUserId(input.workout.user_id);
  const tables = input.syncPlan ? [db.sessions, db.workouts, db.syncQueue] : [db.sessions, db.workouts];
  await db.transaction("rw", tables, async () => {
    const existing = await db.sessions.get(input.clientId);
    if (existing && existing.ownerUserId !== ownerUserId) throw new Error("Тренировка принадлежит другому аккаунту");
    const serverId = input.serverId ?? existing?.serverId ?? null;
    if (existing?.execution) {
      // Dedicated execution transactions own v2 facts. Late generic saves only
      // update identity/navigation and the existing warmup completion metadata.
      const preserved = { ...existing, serverId,
        workout: mergeExecutionWorkoutMetadata(existing.workout, input.workout, serverId ?? existing.workout.id), updatedAt: Date.now() };
      await db.sessions.put(preserved);
      await db.workouts.put(preserved.workout);
    } else {
      const workoutForStore = { ...input.workout, id: serverId ?? input.workout.id };
      await db.sessions.put({ clientId: input.clientId, ownerUserId, serverId, workout: workoutForStore,
        drafts: input.drafts, currentExerciseIndex: input.currentExerciseIndex ?? 0, updatedAt: Date.now() });
      await db.workouts.put(workoutForStore);
      if (input.syncPlan) await enqueueSync({ ownerUserId, type: "update_plan", clientWorkoutId: input.clientId,
        payload: { plan: input.syncPlan } });
    }
    if (serverId && serverId !== input.clientId) await db.workouts.delete(input.clientId);
  });
  if (input.syncPlan) void flushSyncQueue(ownerUserId).catch(() => {
    window.dispatchEvent(new CustomEvent("fitness:sync-error", { detail: { message: "Не удалось синхронизировать сохранённые данные" } }));
  });
}

export async function readLocalSession(clientId: string, ownerUserId?: string) {
  const owner = ownerUserId || currentOwnerUserId();
  if (!owner) return undefined;
  const session = await db.sessions.get(clientId);
  return session?.ownerUserId === owner ? session : undefined;
}

export async function deleteLocalSession(clientId: string): Promise<void> {
  const session = await readLocalSession(clientId);
  if (session) await db.sessions.delete(clientId);
}

let flushing = false;
let pendingFlush: { owner: string; retryFailed: boolean } | null = null;

export async function flushSyncQueue(
  ownerUserId?: string,
  options: { retryFailed?: boolean } = {},
): Promise<{ processed: number; failed: number; dropped: number }> {
  const owner = ownerUserId || currentOwnerUserId();
  if (!owner) return { processed: 0, failed: 0, dropped: 0 };
  if (flushing) {
    pendingFlush = { owner, retryFailed: Boolean(options.retryFailed || (pendingFlush?.owner === owner && pendingFlush.retryFailed)) };
    return { processed: 0, failed: 0, dropped: 0 };
  }
  if (!navigator.onLine) return { processed: 0, failed: 0, dropped: 0 };
  flushing = true;
  let processed = 0;
  let failed = 0;
  let dropped = 0;

  try {
    const items = orderWorkoutQueue(await db.syncQueue.where("ownerUserId").equals(owner).sortBy("createdAt"));
    if (options.retryFailed) {
      const failedIds = items
        .filter((item) => (item.attempts || 0) >= MAX_SYNC_ATTEMPTS)
        .map((item) => item.id);
      if (failedIds.length) {
        await db.syncQueue.bulkUpdate(
          failedIds.map((key) => ({ key, changes: { attempts: 0, lastError: null } })),
        );
        for (const item of items) {
          if (failedIds.includes(item.id)) {
            item.attempts = 0;
            item.lastError = null;
          }
        }
      }
    }
    const blockedWorkouts = new Set<string>();
    const blockedPreparations = new Set<string>();
    for (const item of items) {
      if (typeof item.payload.preparationDraftKey === "string" && blockedPreparations.has(item.payload.preparationDraftKey)) blockedWorkouts.add(item.clientWorkoutId);
      if (blockedWorkouts.has(item.clientWorkoutId)) { failed += 1; continue; }
      const structured = item.payload.executionVersion === 2 || (item.payload.plan && typeof item.payload.plan === "object" && (item.payload.plan as { execution_version?: unknown }).execution_version === 2);
      const locksWorkout = item.type !== "customize_workout" && (structured || item.type === "update_plan");
      if (useUserStore.getState().user?.id !== owner) break;
      if ((item.attempts || 0) >= MAX_SYNC_ATTEMPTS) {
        if (item.type === "customize_workout" && typeof item.payload.draftKey === "string") blockedPreparations.add(item.payload.draftKey);
        if (locksWorkout) blockedWorkouts.add(item.clientWorkoutId);
        failed += 1;
        continue;
      }
      try {
        await processQueueItem(item, owner);
        if (useUserStore.getState().user?.id !== owner) break;
        await db.syncQueue.delete(item.id);
        processed += 1;
      } catch (err) {
        if (useUserStore.getState().user?.id !== owner) break;
        if (item.type === "customize_workout" && typeof item.payload.draftKey === "string") blockedPreparations.add(item.payload.draftKey);
        if (locksWorkout) blockedWorkouts.add(item.clientWorkoutId);
        failed += 1;
        const message = structured ? workoutSyncError(err) : err instanceof Error ? err.message : "sync failed";
        const attempts = (item.attempts || 0) + 1;
        await db.syncQueue.update(item.id, {
          attempts: Math.min(attempts, MAX_SYNC_ATTEMPTS),
          lastError: message,
        });
        // Don't freeze the whole queue forever on one bad item — try next
        continue;
      }
    }
  } finally {
    flushing = false;
    const requested = pendingFlush;
    pendingFlush = null;
    if (requested && useUserStore.getState().user?.id === requested.owner) {
      void flushSyncQueue(requested.owner, { retryFailed: requested.retryFailed }).catch(() => {
        window.dispatchEvent(new CustomEvent("fitness:sync-error", { detail: { message: "Не удалось синхронизировать сохранённые данные" } }));
      });
    }
  }

  if (processed > 0 && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("fitness:sync-complete", { detail: { processed } }));
  }

  return { processed, failed, dropped };
}

async function processQueueItem(item: SyncQueueItem, ownerUserId: string): Promise<void> {
  if (
    !syncItemBelongsToUser(item, ownerUserId) ||
    useUserStore.getState().user?.id !== ownerUserId
  ) {
    throw new Error("Authenticated user changed during synchronization");
  }
  if (item.type === "customize_workout") {
    const warning = await syncWorkoutPreparation(String(item.payload.draftKey), ownerUserId);
    if (warning && typeof window !== "undefined" && useUserStore.getState().user?.id === ownerUserId) toast(warning, "error", 7000);
    return;
  }
  if (item.type === "create_workout") {
    const payload = await reconcilePreparedCreate(item, ownerUserId);
    if (useUserStore.getState().user?.id !== ownerUserId) throw new Error("Аккаунт изменился");
    const workout = await createWorkout({ ...payload, clientWorkoutId: item.clientWorkoutId });
    if (useUserStore.getState().user?.id !== ownerUserId || workout.user_id !== ownerUserId) throw new Error("Аккаунт изменился");
    await rememberWorkoutId(item.clientWorkoutId, workout.id, ownerUserId);
    const session = await db.sessions.get(item.clientWorkoutId);
    if (session?.ownerUserId === ownerUserId) {
      const updated = preserveLocalWorkoutWarmup({
        ...workout,
        status: session.workout.status, started_at: session.workout.started_at, completed_at: session.workout.completed_at,
        sets: session.workout.sets.map((s) => ({ ...s, workout_id: workout.id })),
      }, session.workout);
      await saveLocalSession({
        clientId: item.clientWorkoutId,
        serverId: workout.id,
        workout: updated,
        drafts: session.drafts,
      });
    }
    return;
  }

  if (item.type === "update_profile") {
    const payload = item.payload as {
      anthropometry?: Record<string, unknown>;
      goals?: Record<string, unknown>;
    };
    await updateMyProfile(payload);
    localStorage.removeItem(profileDraftKey(ownerUserId));
    return;
  }

  if (item.type === "upsert_measurement") {
    const payload = item.payload as { date: string; values: BodyMeasurementValues };
    const measurement = await saveBodyMeasurement(payload.date, payload.values);
    await putCachedBodyMeasurement(ownerUserId, measurement);
    return;
  }

  if (item.type === "delete_measurement") {
    const payload = item.payload as { date: string };
    try {
      await deleteBodyMeasurement(payload.date);
    } catch (error) {
      if (!axios.isAxiosError(error) || error.response?.status !== 404) throw error;
    }
    await removeCachedBodyMeasurement(ownerUserId, payload.date);
    return;
  }

  const serverWorkoutId = await resolveServerWorkoutId(item.clientWorkoutId, ownerUserId);

  if (item.type === "update_plan") {
    const payload = item.payload as { plan: WorkoutPlan };
    await updateWorkoutPlan({ workoutId: serverWorkoutId, plan: payload.plan });
    return;
  }

  if (item.type === "add_set") {
    const payload = item.payload as Omit<Parameters<typeof addWorkoutSet>[0], "workoutId">;
    await addWorkoutSet({ ...payload, workoutId: serverWorkoutId, isCompleted: payload.isCompleted ?? true });
    return;
  }

  if (item.type === "complete_workout") {
    const payload = item.payload as {
      executionVersion?: 1 | 2;
      activePlanRevision?: number;
      completedAt?: string;
      durationSec?: number;
      rpe?: number | null;
      aiNotes?: string | null;
    };
    let recoveredTiming: ReturnType<typeof legacyCompletionTiming>;
    if (payload.executionVersion !== 2 && payload.completedAt === undefined && payload.durationSec === undefined) {
      // Older clients saved timing on the completed cache row, without copying it into the queue.
      const ids = [...new Set([serverWorkoutId, item.clientWorkoutId])];
      const cached = (await db.workouts.bulkGet(ids)).find(row =>
        row?.user_id === ownerUserId && row.status === "completed" && (row.plan as WorkoutPlan)?.execution_version !== 2,
      );
      if (cached) recoveredTiming = legacyCompletionTiming(cached.completed_at, cached.duration_sec);
    }
    if (useUserStore.getState().user?.id !== ownerUserId) throw new Error("Аккаунт изменился");
    const workout = await completeWorkout({
      executionVersion: payload.executionVersion,
      activePlanRevision: payload.activePlanRevision,
      completedAt: payload.completedAt,
      durationSec: payload.durationSec,
      ...recoveredTiming,
      workoutId: serverWorkoutId,
      rpe: payload.rpe ?? null,
      aiNotes: payload.aiNotes ?? null,
    });
    await db.workouts.put(workout);
    const session = await db.sessions.get(item.clientWorkoutId);
    if (session?.ownerUserId === ownerUserId) {
      await saveLocalSession({
        clientId: item.clientWorkoutId,
        serverId: serverWorkoutId,
        workout,
        drafts: session.drafts,
      });
    }
    return;
  }

  if (item.type === "delete_workout") {
    await deleteWorkout(serverWorkoutId);
    await db.workouts.delete(serverWorkoutId);
  }
}

export function startSyncListeners(ownerUserId: string): () => void {
  const onOnline = () => {
    retryPendingActivity(ownerUserId);
    void flushSyncQueue(ownerUserId, { retryFailed: true });
  };
  window.addEventListener("online", onOnline);
  // A Funnel/API outage can leave navigator.onLine=true. Opening the app again
  // is an explicit recovery signal, so previously exhausted items get one more cycle.
  onOnline();
  // Periodic background flush while app is open (covers "online but queue stuck")
  const timer = window.setInterval(() => {
    retryPendingActivity(ownerUserId);
    if (navigator.onLine) void flushSyncQueue(ownerUserId);
  }, 20_000);
  return () => {
    window.removeEventListener("online", onOnline);
    window.clearInterval(timer);
  };
}

export async function hasQueuedProfileUpdate(ownerUserId: string): Promise<boolean> {
  return Boolean(await db.syncQueue
    .where("ownerUserId").equals(ownerUserId)
    .and((item) => item.type === "update_profile")
    .first());
}

export async function enqueueProfileUpdate(input: ProfileUpdatePayload): Promise<void> {
  const ownerUserId = requireOwnerUserId();
  const mergedPayload = await db.transaction("rw", db.syncQueue, async () => {
    const existing = await db.syncQueue
      .where("ownerUserId")
      .equals(ownerUserId)
      .and((item) => item.type === "update_profile")
      .sortBy("createdAt");
    const pending = existing.reduce<ProfileUpdatePayload>(
      (merged, item) => mergeProfileUpdates(merged, item.payload as ProfileUpdatePayload),
      {},
    );
    const payload = mergeProfileUpdates(pending, input);
    if (existing.length) await db.syncQueue.bulkDelete(existing.map((item) => item.id));
    await enqueueSync({
      ownerUserId,
      type: "update_profile",
      clientWorkoutId: `profile:${ownerUserId}`,
      payload,
    });
    return payload;
  });
  try {
    localStorage.setItem(profileDraftKey(ownerUserId), JSON.stringify(mergedPayload));
  } catch {
    // The IndexedDB transaction has already saved the authoritative draft.
  }
}

export async function clearQueuedProfileUpdate(ownerUserId?: string): Promise<void> {
  const owner = requireOwnerUserId(ownerUserId);
  const existing = await db.syncQueue
    .where("ownerUserId")
    .equals(owner)
    .and((item) => item.type === "update_profile")
    .primaryKeys();
  if (existing.length) await db.syncQueue.bulkDelete(existing);
  localStorage.removeItem(profileDraftKey(owner));
}
