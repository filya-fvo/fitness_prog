import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { db } from "./schema";
import { adoptMergedLocalData } from "./accountMerge";
import { assertExecutionSessionSnapshot } from "@/utils/workoutExecutionState";
import { apiClient } from "@/api/client";
import { enqueueSync, saveLocalSession, flushSyncQueue } from "./syncQueue";
import { useUserStore } from "@/store/userStore";
import { draftsFromWorkoutSnapshot } from "@/utils/workoutSession";
import { buildExecutionSteps } from "@/utils/workoutExecution";
import { remainingRestMs } from "@/utils/workoutRest";
import type { Workout, WorkoutPlan } from "@/types/workout";
import { beginActiveTopology, finishActiveTopology, readPendingTopology, initializeExecutionSession, commitExecutionAction, claimExecutionSignal, finishExecutionSession, showExecutionStep } from "./workoutExecution";

const owner = "22222222-2222-4222-8222-222222222222";
const client = "11111111-1111-4111-8111-111111111111";
const exercise = "33333333-3333-4333-8333-333333333333";
const clock = { wallMs: 1000, monotonicMs: 1000, processId: "test" };
const plan: WorkoutPlan = { execution_version: 2, exercises: [{ exercise_id: exercise, order: 1, target_sets: 1, rest_sec: 120,
  set_methods: [{ set_number: 1, kind: "cluster", parts: [0, 1, 2].map(i => ({ target_reps: 4, target_weight: 100, pause_after_sec: i < 2 ? 20 : 0 })) }] }] };
const workout: Workout = { id: client, user_id: owner, program_id: null, scheduled_date: "2026-10-19", status: "planned",
  ai_notes: null, rpe: null, started_at: "2026-10-19T09:00:00Z", completed_at: null, plan, sets: [] };
async function seed() { return initializeExecutionSession({ owner, clientWorkoutId: client, serverWorkoutId: client, workout,
  drafts: draftsFromWorkoutSnapshot(workout), now: clock }); }
const action = () => ({ owner, clientWorkoutId: client, action: "complete" as const, actionId: crypto.randomUUID(),
  stepId: buildExecutionSteps(plan)[0].id, confirmedAt: clock, expectedRevision: 0,
  values: { reps: "4", weight: "100", weightMode: "total" as const, durationSec: null }, autoAdvance: true });
beforeEach(async () => { await db.delete(); await db.open(); useUserStore.setState({ user: { id: owner, subscription_status: "plus", onboarding_completed: true } }); });
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllGlobals(); await db.delete(); useUserStore.setState({ user: null }); });

it.each([false, true])("restores merged workout facts and rest (outer owner already moved: %s)", async (alreadyMoved) => {
  const merged = { id: "44444444-4444-4444-8444-444444444444", subscription_status: "plus" as const,
    onboarding_completed: true, merged_from_user_ids: [owner] };
  vi.stubGlobal("localStorage", { getItem: () => null, removeItem: vi.fn() });
  await seed();
  const { session } = await commitExecutionAction(action());
  const queued = await db.syncQueue.toArray();
  expect(session.execution?.progress.rest).toBeTruthy();
  if (alreadyMoved) {
    await db.sessions.update(client, { ownerUserId: merged.id, workout: { ...session.workout, user_id: merged.id } });
  }
  await adoptMergedLocalData(merged);
  await adoptMergedLocalData(merged);
  useUserStore.setState({ user: merged });
  db.close(); await db.open();

  const restored = (await db.sessions.get(client))!;
  assertExecutionSessionSnapshot(restored, merged.id, clock);
  expect(restored.drafts).toEqual(session.drafts);
  expect(restored.execution).toEqual({ ...session.execution, owner: merged.id, progress: {
    ...session.execution!.progress, rest: { ...session.execution!.progress.rest, owner: merged.id },
  } });
  expect(await db.syncQueue.toArray()).toEqual(queued.map(item => ({ ...item, ownerUserId: merged.id })));
  const resumed = await initializeExecutionSession({ owner: merged.id, clientWorkoutId: client, serverWorkoutId: client,
    workout: { ...workout, user_id: merged.id }, drafts: [], now: clock });
  expect(remainingRestMs(resumed.execution!.progress.rest!, clock)).toBe(20000);
});

it("does not relabel a session containing a different account's workout", async () => {
  const merged = { id: "44444444-4444-4444-8444-444444444444", subscription_status: "plus" as const,
    onboarding_completed: true, merged_from_user_ids: [owner] };
  vi.stubGlobal("localStorage", { getItem: () => null, removeItem: vi.fn() });
  const session = await seed();
  await db.sessions.update(client, { workout: { ...session.workout, user_id: exercise } });
  const before = await db.sessions.get(client);

  await adoptMergedLocalData(merged);

  expect(await db.sessions.get(client)).toEqual(before);
});

it("keeps a pending plan edit recoverable after an account merge", async () => {
  const merged = { id: "44444444-4444-4444-8444-444444444444", subscription_status: "plus" as const,
    onboarding_completed: true, merged_from_user_ids: [owner] };
  vi.stubGlobal("localStorage", { getItem: () => null, removeItem: vi.fn() });
  await seed();
  const operation = { operation_id: crypto.randomUUID(), action: "resize_exercise" as const, subject_id: exercise,
    target_count: 2, expected_plan_revision: 0, preview_fingerprint: "a".repeat(64) };
  await beginActiveTopology(owner, client, operation);
  await adoptMergedLocalData(merged);
  useUserStore.setState({ user: merged });

  expect(await readPendingTopology(owner, client)).toBeNull();
  expect(await readPendingTopology(merged.id, client)).toEqual(operation);
  await expect(commitExecutionAction({ ...action(), owner: merged.id })).rejects.toThrow("Сначала завершите изменение плана");
});

it("recovers an interrupted plan edit and binds subsequent set and finish operations to the new revision", async () => {
  await seed();
  const operation = { operation_id: crypto.randomUUID(), action: "resize_exercise" as const, subject_id: exercise,
    target_count: 2, expected_plan_revision: 0, preview_fingerprint: "a".repeat(64) };
  await beginActiveTopology(owner, client, operation);
  db.close(); await db.open();
  expect(await readPendingTopology(owner, client)).toEqual(operation);
  await expect(commitExecutionAction(action())).rejects.toThrow("Сначала завершите изменение плана");
  await expect(finishExecutionSession({ owner, clientWorkoutId: client, actionId: crypto.randomUUID(), now: clock, rpe: 7, aiNotes: null }))
    .rejects.toThrow("Сначала завершите изменение плана");
  expect(await db.syncQueue.count()).toBe(0);

  const resized: WorkoutPlan = { ...plan, active_plan_revision: 1, exercises: [{ ...plan.exercises[0], target_sets: 2 }] };
  const session = await finishActiveTopology(owner, client, operation.operation_id, { ...workout, plan: resized });
  expect(await readPendingTopology(owner, client)).toBeNull();
  expect(await beginActiveTopology(owner, client, operation)).toBe(false);
  expect(await readPendingTopology(owner, client)).toBeNull();
  expect(await finishActiveTopology(owner, client, operation.operation_id, { ...workout, plan: resized })).toEqual(session);
  expect(session.drafts).toHaveLength(2);
  await commitExecutionAction({ ...action(), expectedRevision: session.execution!.revision });
  await finishExecutionSession({ owner, clientWorkoutId: client, actionId: crypto.randomUUID(), now: clock, rpe: 7, aiNotes: null });
  expect((await db.syncQueue.orderBy("createdAt").toArray()).map(item => [item.type, item.payload.activePlanRevision]))
    .toEqual([["add_set", 1], ["complete_workout", 1]]);
});

it("a pending local set is never removed when topology change is requested", async () => {
  await seed();
  const recorded = await commitExecutionAction(action());
  const operation = { operation_id: crypto.randomUUID(), action: "resize_exercise" as const, subject_id: exercise,
    target_count: 2, preview_fingerprint: "b".repeat(64) };
  await expect(beginActiveTopology(owner, client, operation)).rejects.toThrow();
  expect(await readPendingTopology(owner, client)).toBeNull();
  expect(await db.syncQueue.count()).toBe(1);
  expect((await db.sessions.get(client))?.drafts).toEqual(recorded.session.drafts);
});

it("keeps local warmup and the selected exercise when the server confirms another exercise was added", async () => {
  const second = "44444444-4444-4444-8444-444444444444";
  const added = "55555555-5555-4555-8555-555555555555";
  const canonical = { ...plan, exercises: [...plan.exercises, { exercise_id: second, order: 2, target_sets: 2 }] };
  const local = { ...workout, plan: { ...canonical, warmup_pending: true, warmup_location: "home" } };
  await initializeExecutionSession({ owner, clientWorkoutId: client, serverWorkoutId: client,
    workout: local, drafts: draftsFromWorkoutSnapshot(local), now: clock });
  const selected = buildExecutionSteps(canonical).find(step => step.exerciseId === second)!;
  await showExecutionStep(owner, client, selected.id);
  const operation = { operation_id: crypto.randomUUID(), action: "append_exercise" as const, subject_id: added,
    target_count: 2, expected_plan_revision: 0, preview_fingerprint: "a".repeat(64) };
  await beginActiveTopology(owner, client, operation);
  const accepted = await finishActiveTopology(owner, client, operation.operation_id, { ...workout, plan: {
    ...canonical, active_plan_revision: 1, exercises: [...canonical.exercises, { exercise_id: added, order: 3, target_sets: 2 }],
  } });
  expect(accepted.workout.plan).toMatchObject({ active_plan_revision: 1, warmup_pending: true, warmup_location: "home" });
  expect(accepted.currentExerciseIndex).toBe(1);
  expect(accepted.execution?.viewStepId).toBe(selected.id);
  expect(accepted.execution?.progress.cursor).toBe(buildExecutionSteps(canonical)[0].id);
});


it("records a manually chosen later superset exercise and restores unfinished earlier work", async () => {
  const second = "55555555-5555-4555-8555-555555555555";
  const grouped: WorkoutPlan = { execution_version: 2, exercises: [
    { exercise_id: exercise, order: 1, target_sets: 1 }, { exercise_id: second, order: 2, target_sets: 1 },
  ], groups: [{ id: "group", kind: "superset", exercise_ids: [exercise, second], rounds: 1, transition_sec: 0, round_rest_sec: 90 }] };
  const groupedWorkout = { ...workout, plan: grouped };
  await initializeExecutionSession({ owner, clientWorkoutId: client, serverWorkoutId: client, workout: groupedWorkout,
    drafts: draftsFromWorkoutSnapshot(groupedWorkout), now: clock });
  const steps = buildExecutionSteps(grouped);
  const selected = await showExecutionStep(owner, client, steps[1].id);
  const saved = await commitExecutionAction({ ...action(), stepId: steps[1].id, expectedRevision: selected.execution!.revision, autoAdvance: false });
  expect(saved.accepted).toBe(true);
  expect(saved.session.execution!.progress.cursor).toBe(steps[0].id);
  expect(saved.session.execution!.progress.facts[steps[1].id]).toBe("completed");
  expect((await db.syncQueue.toArray())[0].payload).toMatchObject({ exerciseId: second, isCompleted: true });
  db.close(); await db.open();
  const restored = await initializeExecutionSession({ owner, clientWorkoutId: client, serverWorkoutId: client, workout: groupedWorkout, drafts: [], now: clock });
  expect(restored.execution!.progress.facts[steps[0].id]).toBe("pending");
  expect(restored.execution!.progress.facts[steps[1].id]).toBe("completed");
  const undone = await commitExecutionAction({ ...action(), action: "undo", actionId: crypto.randomUUID(), stepId: steps[1].id,
    undoActionId: restored.execution!.progress.lastAction!.actionId, expectedRevision: restored.execution!.revision, autoAdvance: false });
  expect(undone.session.execution!.progress.cursor).toBe(steps[0].id);
  expect(undone.session.execution!.progress.facts[steps[1].id]).toBe("pending");
});

it("keeps a manually edited set usable when another tab changes only the viewed exercise", async () => {
  const second = "55555555-5555-4555-8555-555555555555";
  const two: WorkoutPlan = { execution_version: 2, exercises: [{ exercise_id: exercise, order: 1, target_sets: 1 }, { exercise_id: second, order: 2, target_sets: 1 }] };
  const sessionWorkout = { ...workout, plan: two };
  await initializeExecutionSession({ owner, clientWorkoutId: client, serverWorkoutId: client, workout: sessionWorkout, drafts: draftsFromWorkoutSnapshot(sessionWorkout), now: clock });
  const steps = buildExecutionSteps(two);
  const opened = await showExecutionStep(owner, client, steps[1].id);
  const captured = JSON.stringify(opened.drafts.find(item => item.exerciseId === second));
  const otherTab = await showExecutionStep(owner, client, steps[0].id);
  const saved = await commitExecutionAction({ ...action(), stepId: steps[1].id, expectedRevision: otherTab.execution!.revision,
    values: { ...action().values, baseDraft: captured, manualSelection: true } });
  expect(saved.accepted).toBe(true);
  expect(saved.session.execution!.progress.facts[steps[1].id]).toBe("completed");
});

it("restores a manually selected later cluster part with its rest and earlier work pending", async () => {
  const first = "55555555-5555-4555-8555-555555555555";
  const combined: WorkoutPlan = { ...plan, exercises: [
    { exercise_id: first, order: 1, target_sets: 1 }, { ...plan.exercises[0], order: 2 },
  ] };
  const sessionWorkout = { ...workout, plan: combined };
  await initializeExecutionSession({ owner, clientWorkoutId: client, serverWorkoutId: client, workout: sessionWorkout,
    drafts: draftsFromWorkoutSnapshot(sessionWorkout), now: clock });
  const steps = buildExecutionSteps(combined);
  const selected = await showExecutionStep(owner, client, steps[1].id);
  const saved = await commitExecutionAction({ ...action(), stepId: steps[1].id, expectedRevision: selected.execution!.revision, autoAdvance: false });
  expect(saved.session.execution!.progress.cursor).toBe(steps[2].id);
  expect(saved.session.execution!.progress.rest?.durationSec).toBe(20);
  db.close(); await db.open();
  const restored = await initializeExecutionSession({ owner, clientWorkoutId: client, serverWorkoutId: client, workout: sessionWorkout, drafts: [], now: clock });
  expect(restored.execution!.progress.facts[steps[0].id]).toBe("pending");
  expect(restored.execution!.progress.facts[steps[1].id]).toBe("completed");
  expect(restored.execution!.progress.cursor).toBe(steps[2].id);
});

it("never replaces a valid durable typed session with a damaged incoming target snapshot", async () => {
  const typedWorkout = structuredClone(workout);
  (typedWorkout.plan as WorkoutPlan).exercises[0].target = { kind: "weight_reps", reps_min: 12, reps_max: 15, target_weight: 40 };
  await initializeExecutionSession({ owner, clientWorkoutId: client, serverWorkoutId: client, workout: typedWorkout,
    drafts: draftsFromWorkoutSnapshot(typedWorkout), now: clock });
  await commitExecutionAction(action());
  const valid = (await db.sessions.get(client))!;
  const damaged = structuredClone(typedWorkout);
  (damaged.plan as WorkoutPlan).exercises[0].target = { kind: "timed", duration_sec: 0 };
  await initializeExecutionSession({ owner, clientWorkoutId: client, serverWorkoutId: client, workout: damaged, drafts: [], now: clock });
  const restored = (await db.sessions.get(client))!;
  expect(restored.workout).toEqual(valid.workout);
  expect(restored.drafts).toEqual(valid.drafts);
  expect(restored.execution!.snapshotKey).toEqual(valid.execution!.snapshotKey);
});

it("commits part, cursor, pause and complete queue payload atomically from confirmation time", async () => {
  await seed();
  const saved = await commitExecutionAction(action());
  const durable = (await db.sessions.get(client))!;
  expect(saved.session.execution?.revision).toBe(1);
  expect(durable.drafts[0].parts?.map(part => part.status)).toEqual(["completed", "pending", "pending"]);
  expect(durable.drafts[0].reps).toBe("");
  expect(remainingRestMs(durable.execution!.progress.rest!, { ...clock, wallMs: 11000, monotonicMs: 11000 })).toBe(10000);
  const queued = await db.syncQueue.toArray();
  expect(queued).toHaveLength(1);
  expect(queued[0].payload).toMatchObject({ executionVersion: 2, executionKind: "cluster", baseExecutionRevision: 0,
    parts: [{ reps: 4, weight: 100, status: "completed" }, { status: "pending" }, { status: "pending" }] });
});

it("corrects a cluster's shared weight without resetting the current rest or changing other repetitions", async () => {
  await seed();
  const first = await commitExecutionAction(action());
  const steps = buildExecutionSteps(plan);
  const next = action();
  const second = await commitExecutionAction({ ...next, stepId: steps[1].id, expectedRevision: first.session.execution!.revision,
    confirmedAt: { ...clock, wallMs: 22000, monotonicMs: 22000 }, values: { ...next.values, reps: "5" } });
  const correction = action();
  const saved = await commitExecutionAction({ ...correction, action: "correct", expectedRevision: second.session.execution!.revision,
    values: { ...correction.values, weight: "97.5" } });
  expect(saved.session.execution!.progress.rest).toEqual(second.session.execution!.progress.rest);
  expect(saved.session.drafts[0].parts?.map(part => [part.id, part.reps, part.weight, part.status])).toEqual(
    second.session.drafts[0].parts?.map(part => [part.id, part.reps, part.weight === null ? null : 97.5, part.status]),
  );
  expect((await db.syncQueue.get(correction.actionId))?.payload).toMatchObject({ parts: [
    { reps: 4, weight: 97.5 }, { reps: 5, weight: 97.5 }, { status: "pending", weight: null },
  ] });
});
it("storage failure rolls back result and cursor and never creates a rest", async () => {
  await seed();
  vi.spyOn(db.syncQueue, "add").mockRejectedValue(new Error("storage unavailable"));
  await expect(commitExecutionAction(action())).rejects.toThrow("storage unavailable");
  const durable = (await db.sessions.get(client))!;
  expect(durable.execution!.revision).toBe(0);
  expect(durable.execution!.progress.rest).toBeNull();
  expect(durable.drafts[0].parts?.every(part => part.status === "pending")).toBe(true);
});
it("double action identity is a no-op and another stale tab cannot overwrite the result", async () => {
  await seed();
  const request = action();
  await commitExecutionAction(request);
  const repeated = await commitExecutionAction(request);
  expect(repeated.accepted).toBe(false);
  expect(await db.syncQueue.count()).toBe(1);
  await expect(commitExecutionAction({ ...request, actionId: crypto.randomUUID() })).rejects.toThrow();
});
it("two signal claimants produce one durable notification claim without recording new work", async () => {
  await seed(); await commitExecutionAction(action());
  const now = { ...clock, wallMs: 22000, monotonicMs: 22000 };
  const results = await Promise.all([claimExecutionSignal(owner, client, now, true), claimExecutionSignal(owner, client, now, true)]);
  expect(results.filter(result => result.claimed)).toHaveLength(1);
  expect(await db.syncQueue.count()).toBe(1);
  const durable = (await db.sessions.get(client))!;
  expect(durable.drafts[0].parts?.filter(part => part.status === "completed")).toHaveLength(1);
});
it("account change cannot commit into another owner's active session", async () => {
  await seed();
  useUserStore.setState({ user: { id: "44444444-4444-4444-8444-444444444444", subscription_status: "plus", onboarding_completed: true } });
  await expect(commitExecutionAction(action())).rejects.toThrow();
  expect(await db.syncQueue.count()).toBe(0);
});

it("does not overwrite a set whose locally saved draft changed in another tab", async () => {
  await seed();
  const first = (await db.sessions.get(client))!;
  const original = JSON.stringify(first.drafts[0]);
  first.drafts[0].note = "другие данные";
  first.execution!.revision += 1;
  await db.sessions.put(first);
  await expect(commitExecutionAction({ ...action(), expectedRevision: first.execution!.revision,
    values: { ...action().values, baseDraft: original } })).rejects.toThrow("подход изменён");
  expect((await db.sessions.get(client))!.drafts[0].note).toBe("другие данные");
  expect(await db.syncQueue.count()).toBe(0);
});

it("a late generic session save cannot overwrite initialized compound facts or pause", async () => {
  await seed(); await commitExecutionAction(action());
  await saveLocalSession({ clientId: client, serverId: client, workout, drafts: draftsFromWorkoutSnapshot(workout), currentExerciseIndex: 0 });
  const durable = (await db.sessions.get(client))!;
  expect(durable.execution!.revision).toBe(1);
  expect(durable.drafts[0].parts?.[0].status).toBe("completed");
  expect(durable.workout.sets[0].parts?.[0].status).toBe("completed");
  expect(durable.execution!.progress.rest?.durationSec).toBe(20);
});
it("outbox projects every v2 field into the REST request", async () => {
  await seed(); await commitExecutionAction(action());
  vi.stubGlobal("navigator", { onLine: true });
  const payload = (await db.syncQueue.toArray())[0].payload;
  const post = vi.spyOn(apiClient, "post").mockResolvedValue({ data: { id: crypto.randomUUID(), workout_id: client,
    exercise_id: exercise, set_number: 1, reps: null, weight: null, is_completed: false, execution_kind: "cluster", execution_revision: 1, parts: payload.parts } });
  await flushSyncQueue(owner);
  expect(post).toHaveBeenCalledWith(`/workouts/${client}/sets`, expect.objectContaining({ execution_version: 2,
    execution_kind: "cluster", base_execution_revision: 0, client_operation_id: payload.clientOperationId, parts: payload.parts }));
});
it("clears an offline workout deletion once the server acknowledges a retry", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  await db.workouts.put(workout);
  const id = crypto.randomUUID();
  await db.syncQueue.add({
    id, ownerUserId: owner, clientWorkoutId: client, type: "delete_workout",
    createdAt: Date.now(), attempts: 0, lastError: null, payload: {},
  });
  const remove = vi.spyOn(apiClient, "delete")
    .mockRejectedValueOnce(new Error("Response lost after delete"))
    .mockResolvedValueOnce({ status: 204 });
  expect(await flushSyncQueue(owner)).toMatchObject({ processed: 0, failed: 1 });
  expect(await db.syncQueue.get(id)).toMatchObject({ attempts: 1 });
  expect(await flushSyncQueue(owner)).toMatchObject({ processed: 1, failed: 0 });
  expect(remove.mock.calls).toEqual([[`/workouts/${client}`], [`/workouts/${client}`]]);
  expect(await db.syncQueue.get(id)).toBeUndefined();
  expect(await db.workouts.get(client)).toBeUndefined();
});

it("a failed v2 operation blocks dependent writes of that workout and keeps all queued facts", async () => {
  await seed(); await commitExecutionAction(action());
  await db.syncQueue.add({ id: crypto.randomUUID(), ownerUserId: owner, clientWorkoutId: client, type: "add_set", createdAt: Date.now() + 5,
    attempts: 0, lastError: null, payload: { ...(await db.syncQueue.toArray())[0].payload, baseExecutionRevision: 1 } });
  vi.stubGlobal("navigator", { onLine: true });
  const post = vi.spyOn(apiClient, "post").mockRejectedValue(new Error("server conflict"));
  await flushSyncQueue(owner);
  expect(post).toHaveBeenCalledTimes(1);
  expect(await db.syncQueue.count()).toBe(2);
});

it("partial finish stays behind all part writes and stops only the rest", async () => {
  await seed(); await commitExecutionAction(action());
  const result = await finishExecutionSession({ owner, clientWorkoutId: client, actionId: crypto.randomUUID(),
    now: { ...clock, wallMs: Date.parse("2026-10-19T09:10:00Z") }, rpe: 7, aiNotes: null });
  expect(result.workout.status).toBe("completed");
  expect(result.drafts[0].parts?.map(part => part.status)).toEqual(["completed", "pending", "pending"]);
  expect(result.execution?.progress.rest).toBeNull();
  const queue = await db.syncQueue.orderBy("createdAt").toArray();
  expect(queue.map(item => item.type)).toEqual(["add_set", "complete_workout"]);
  expect(queue[1].payload).toMatchObject({ executionVersion: 2, rpe: 7 });
});

it("rejects an undeliverable oversized note before committing work or starting rest", async () => {
  await seed();
  const request = action();
  await expect(commitExecutionAction({ ...request, values: { ...request.values, note: "x".repeat(1001) } })).rejects.toThrow();
  expect((await db.sessions.get(client))!.execution!.revision).toBe(0);
  expect(await db.syncQueue.count()).toBe(0);
});

it("outbox preserves offline completion confirmation and duration through the REST boundary", async () => {
  await seed(); await commitExecutionAction(action());
  const completedAt = "2026-10-19T09:10:00.000Z";
  await finishExecutionSession({ owner, clientWorkoutId: client, actionId: crypto.randomUUID(), now: { ...clock, wallMs: Date.parse(completedAt) }, rpe: 7, aiNotes: null });
  vi.stubGlobal("navigator", { onLine: true });
  const queued = (await db.syncQueue.orderBy("createdAt").toArray())[0].payload;
  vi.spyOn(apiClient, "post").mockResolvedValue({ data: { id: crypto.randomUUID(), workout_id: client,
    exercise_id: exercise, set_number: 1, reps: null, weight: null, is_completed: false, execution_kind: "cluster", execution_revision: 1, parts: queued.parts } });
  const put = vi.spyOn(apiClient, "put").mockResolvedValue({ data: { ...workout, status: "completed", completed_at: completedAt, duration_sec: 600 } });
  await flushSyncQueue(owner);
  expect(put).toHaveBeenCalledWith(`/workouts/${client}/complete`, expect.objectContaining({ execution_version: 2, completed_at: completedAt, duration_sec: 600 }));
  expect(await db.syncQueue.count()).toBe(0);
});

it("recovers a legacy queue item's completion time from its completed local workout", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  const completedAt = "2026-10-19T09:10:00.000Z";
  const legacy = { ...workout, plan: { exercises: [] }, status: "completed" as const,
    completed_at: completedAt, duration_sec: 600 };
  await db.workouts.put(legacy);
  await enqueueSync({ ownerUserId: owner, clientWorkoutId: client, type: "complete_workout", payload: { rpe: 7 } });
  const put = vi.spyOn(apiClient, "put").mockResolvedValue({ data: legacy });

  await flushSyncQueue(owner);

  expect(put).toHaveBeenCalledWith(`/workouts/${client}/complete`, expect.objectContaining({
    execution_version: 1, completed_at: completedAt, duration_sec: 600,
  }));
  expect(await db.syncQueue.count()).toBe(0);
});

it("refuses a persisted rest targeting the wrong planned part without deleting facts", async () => {
  await seed(); await commitExecutionAction(action());
  const saved = (await db.sessions.get(client))!;
  saved.execution!.progress.rest!.targetStep = buildExecutionSteps(plan)[2];
  await db.sessions.put(saved);
  await expect(seed()).rejects.toThrow();
  expect((await db.sessions.get(client))!.drafts[0].parts?.[0].status).toBe("completed");
  expect(await db.syncQueue.count()).toBe(1);
});
it("refuses an unknown persisted envelope version and a cursor contradicting actual parts", async () => {
  await seed(); await commitExecutionAction(action());
  const saved = (await db.sessions.get(client))!;
  await db.sessions.put({ ...saved, execution: { ...saved.execution!, version: 2 } } as unknown as typeof saved);
  await expect(seed()).rejects.toThrow();
  saved.execution!.progress.cursor = buildExecutionSteps(plan)[2].id;
  await db.sessions.put(saved);
  await expect(seed()).rejects.toThrow();
});
it("accepts a semantically identical durable snapshot key with different object key order", async () => {
  await seed();
  const saved = (await db.sessions.get(client))!;
  const key = JSON.parse(saved.execution!.snapshotKey);
  saved.execution!.snapshotKey = JSON.stringify(Object.fromEntries(Object.entries(key).reverse()));
  await db.sessions.put(saved);
  await expect(seed()).resolves.toMatchObject({ clientId: client });
});

it("an old correction form cannot overwrite a newer recorded parent revision", async () => {
  await seed(); await commitExecutionAction(action());
  await commitExecutionAction({ ...action(), action: "correct", actionId: crypto.randomUUID(), expectedRevision: 1, values: { ...action().values, reps: "3" } });
  await expect(commitExecutionAction({ ...action(), action: "correct", actionId: crypto.randomUUID(), expectedRevision: 2,
    values: { ...action().values, reps: "5", baseSetRevision: 1 } })).rejects.toThrow();
  expect((await db.sessions.get(client))!.drafts[0].parts?.[0].reps).toBe(3);
  expect(await db.syncQueue.count()).toBe(2);
});

it("an ordinary participant skip persists in root, outbox and restored facts", async () => {
  const ordinaryPlan: WorkoutPlan = { execution_version: 2, exercises: [{ exercise_id: exercise, order: 1, target_sets: 2, rest_sec: 60 }] };
  const ordinary = { ...workout, plan: ordinaryPlan };
  await initializeExecutionSession({ owner, clientWorkoutId: client, serverWorkoutId: client, workout: ordinary, drafts: draftsFromWorkoutSnapshot(ordinary), now: clock });
  const saved = await commitExecutionAction({ ...action(), action: "skip", stepId: buildExecutionSteps(ordinaryPlan)[0].id, values: undefined });
  expect(saved.session.workout.sets[0]).toMatchObject({ is_skipped: true, is_completed: false });
  const payload = (await db.syncQueue.toArray())[0].payload;
  expect(payload).toMatchObject({ executionVersion: 2, executionKind: "standard", isSkipped: true, isCompleted: false });
  vi.stubGlobal("navigator", { onLine: true });
  const post = vi.spyOn(apiClient, "post").mockResolvedValue({ data: saved.session.workout.sets[0] });
  await flushSyncQueue(owner);
  expect(post).toHaveBeenCalledWith(`/workouts/${client}/sets`, expect.objectContaining({ is_skipped: true, is_completed: false }));
});

it("skips every remaining set of one exercise and undoes the whole action after reopening", async () => {
  const other = "44444444-4444-4444-8444-444444444444";
  const ordinaryPlan: WorkoutPlan = { execution_version: 2, exercises: [
    { exercise_id: exercise, order: 1, target_sets: 3, rest_sec: 0 },
    { exercise_id: other, order: 2, target_sets: 1, rest_sec: 0 },
  ] };
  const ordinary = { ...workout, plan: ordinaryPlan };
  await initializeExecutionSession({ owner, clientWorkoutId: client, serverWorkoutId: client, workout: ordinary, drafts: draftsFromWorkoutSnapshot(ordinary), now: clock });
  const [first, second, third, next] = buildExecutionSteps(ordinaryPlan);
  const recorded = await commitExecutionAction({ ...action(), stepId: first.id });
  const skipId = crypto.randomUUID();
  const skip = { ...action(), action: "skip_exercise" as const, stepId: second.id,
    actionId: skipId, expectedRevision: recorded.session.execution!.revision, values: undefined, autoAdvance: false };
  const realAdd = db.syncQueue.add.bind(db.syncQueue);
  const add = vi.spyOn(db.syncQueue, "add").mockImplementationOnce(realAdd)
    .mockRejectedValueOnce(new Error("storage unavailable"));
  await expect(commitExecutionAction(skip)).rejects.toThrow("storage unavailable");
  add.mockRestore();
  expect(await db.syncQueue.count()).toBe(1);
  expect(await db.sessions.get(client)).toEqual(recorded.session);

  const skipped = await commitExecutionAction(skip);
  expect(skipped.session.execution!.progress.facts).toEqual({ [first.id]: "completed", [second.id]: "skipped", [third.id]: "skipped", [next.id]: "pending" });
  expect(skipped.session.execution).toMatchObject({ viewStepId: next.id, progress: { rest: null } });
  const queued = await db.syncQueue.orderBy("createdAt").toArray();
  expect(queued.slice(1).map(item => item.payload)).toMatchObject([{ setNumber: 2, isSkipped: true }, { setNumber: 3, isSkipped: true }]);
  expect(new Set(queued.map(item => item.payload.clientOperationId)).size).toBe(3);
  const corrupt = structuredClone(skipped.session);
  corrupt.execution!.progress.lastAction!.previousFacts[first.id] = "completed";
  expect(() => assertExecutionSessionSnapshot(corrupt, owner, clock)).toThrow();

  db.close();
  await db.open();
  const restored = await initializeExecutionSession({ owner, clientWorkoutId: client, serverWorkoutId: client, workout: ordinary, drafts: [], now: clock });
  const undo = await commitExecutionAction({ ...action(), action: "undo", stepId: second.id, undoActionId: skipId,
    expectedRevision: restored.execution!.revision, values: undefined });
  expect(undo.session.execution!.progress.facts).toEqual(recorded.session.execution!.progress.facts);
  expect(undo.session.workout.sets.find(set => set.set_number === 1)).toMatchObject({ reps: 4, weight: 100, is_completed: true });
  expect((await db.syncQueue.orderBy("createdAt").toArray()).slice(-2).map(item => item.payload)).toMatchObject([
    { setNumber: 2, baseExecutionRevision: 1, isSkipped: false },
    { setNumber: 3, baseExecutionRevision: 1, isSkipped: false },
  ]);
});

it("can end rest and finish at the bounded action history without corrupting recovery", async () => {
  await seed();
  const recorded = await commitExecutionAction(action());
  const session = recorded.session;
  session.execution!.progress.processedActionIds = [...session.execution!.progress.processedActionIds, ...Array.from({ length: 15999 }, (_, index) => `history-${index}`)];
  await db.sessions.put(session);
  const { changeExecutionRest } = await import("./workoutExecution");
  const changed = await changeExecutionRest({ owner, clientWorkoutId: client, transitionId: session.execution!.progress.rest!.transitionId, actionId: crypto.randomUUID(), now: clock, autoAdvance: true });
  expect(changed.execution!.progress.processedActionIds.length).toBeLessThanOrEqual(16000);
  const finished = await finishExecutionSession({ owner, clientWorkoutId: client, actionId: crypto.randomUUID(), now: clock, rpe: 7, aiNotes: null });
  expect(finished.execution!.progress.processedActionIds.length).toBeLessThanOrEqual(16000);
  expect((await initializeExecutionSession({ owner, clientWorkoutId: client, serverWorkoutId: client, workout, drafts: [], now: clock })).workout.status).toBe("completed");
});
