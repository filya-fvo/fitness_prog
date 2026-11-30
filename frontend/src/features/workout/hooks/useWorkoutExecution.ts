import { liveQuery } from "dexie";
import { db } from "@/db/schema";
import { assertExecutionSessionSnapshot } from "@/utils/workoutExecutionState";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { initializeExecutionSession, commitExecutionAction, claimExecutionSignal, changeExecutionRest, finishExecutionSession, showExecutionStep, startExecutionTimer,
  type ExecutionValues } from "@/db/workoutExecution";
import { flushSyncQueue } from "@/db/syncQueue";
import type { LocalWorkoutSession } from "@/db/schema";
import { useWorkoutStore } from "@/store/workoutStore";
import { useUserStore } from "@/store/userStore";
import { buildExecutionSteps, type TransitionInput } from "@/utils/workoutExecution";
import { remainingRestMs, executionRestNeedsConfirmation, workoutClockSnapshot } from "@/utils/workoutRest";
import type { WorkoutPlan } from "@/types/workout";
import { toUserMessage } from "@/utils/errors";
import { hapticNotification } from "@/lib/telegram";
import { confirmAction } from "@/lib/telegram";
import { useTimerNotificationDelivery } from "./useTimerNotificationDelivery";

export function useWorkoutExecution(enabled: boolean, autoAdvance: boolean) {
  const owner = useUserStore(state => state.user?.id);
  const client = useWorkoutStore(state => state.clientWorkoutId);
  const workoutId = useWorkoutStore(state => state.activeWorkout?.id);
  const plan = useWorkoutStore(state => state.activeWorkout?.plan) as WorkoutPlan | undefined;
  const execution = useWorkoutStore(state => state.execution);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, setClock] = useState(workoutClockSnapshot);
  const generation = useRef(0);
  const busyRef = useRef(false);
  const claiming = useRef(false);
  const editing = useRef(false);
  const preference = useRef(autoAdvance);
  preference.current = autoAdvance;
  const delivery = useTimerNotificationDelivery(() => "Отдых завершён. Продолжите следующий шаг", enabled ? workoutId : null);
  const notify = useRef(delivery.finish);
  notify.current = delivery.finish;

  const apply = useCallback((session: LocalWorkoutSession, current: number) => {
    if (current !== generation.current || useUserStore.getState().user?.id !== owner || session.clientId !== client) return false;
    const store = useWorkoutStore.getState();
    const viewStepId = store.execution?.viewStepId;
    const samePlan = session.execution?.snapshotKey === store.execution?.snapshotKey;
    const projected = editing.current && viewStepId && session.execution && samePlan ? { ...session, currentExerciseIndex: store.currentExerciseIndex,
      execution: { ...session.execution, viewStepId } } : session;
    return store.applyExecutionSession(projected, workoutClockSnapshot());
  }, [owner, client]);
  const sync = useCallback(() => {
    const current = generation.current;
    if (owner) void flushSyncQueue(owner).catch(() => {
      if (current === generation.current) setError("Результат сохранён на устройстве. Синхронизация повторится при восстановлении связи");
    });
  }, [owner]);
  const reload = useCallback(async () => {
    const current = generation.current;
    const state = useWorkoutStore.getState();
    if (!enabled || !owner || !client || !state.activeWorkout || state.activeWorkout.user_id !== owner) return;
    try {
      const session = await initializeExecutionSession({ owner, clientWorkoutId: client, serverWorkoutId: state.serverWorkoutId,
        workout: state.activeWorkout, drafts: state.drafts, now: workoutClockSnapshot() });
      if (apply(session, current)) { setReady(true); setClock(workoutClockSnapshot()); }
    } catch (err) { if (current === generation.current) setError(toUserMessage(err, "Не удалось восстановить выполнение")); }
  }, [apply, client, enabled, owner]);
  useEffect(() => {
    generation.current += 1; busyRef.current = false; claiming.current = false; editing.current = false; setBusy(false); setReady(false); setError(null);
    if (enabled) void reload();
    return () => { generation.current += 1; };
  }, [enabled, owner, client, workoutId, reload]);

  useEffect(() => {
    if (!enabled || !ready || !owner || !client) return;
    const update = () => {
      const now = workoutClockSnapshot();
      setClock(now);
      const store = useWorkoutStore.getState();
      store.projectExecutionTime(now);
      const rest = store.execution?.progress.rest;
      if (!rest || rest.completionNotified || executionRestNeedsConfirmation(rest, now) || remainingRestMs(rest, now) > 0 || claiming.current) return;
      claiming.current = true;
      const current = generation.current;
      void claimExecutionSignal(owner, client, now, preference.current && !editing.current).then(result => {
        if (result.claimed && apply(result.session, current)) {
          hapticNotification("success");
          window.dispatchEvent(new CustomEvent("fitness:execution-rest-ended", { detail: { transitionId: rest.transitionId } }));
          void notify.current(rest.endsAt, "Отдых завершён. Продолжите следующий шаг").catch(() => { if (current === generation.current) setError("Не удалось доставить уведомление об отдыхе"); });
        }
      }).catch(err => { if (current === generation.current) setError(toUserMessage(err, "Не удалось сохранить окончание отдыха")); })
        .finally(() => { if (current === generation.current) claiming.current = false; });
    };
    const resume = () => { if (document.visibilityState !== "hidden") void reload(); };
    update();
    const timer = window.setInterval(update, 250);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("focus", resume);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume); window.removeEventListener("focus", resume); };
  }, [apply, client, enabled, owner, ready, reload]);

  useEffect(() => {
    if (!enabled || !ready || !owner || !client) return;
    const current = generation.current;
    const subscription = liveQuery(() => db.sessions.get(client)).subscribe({
      next: session => {
        if (!session?.execution || current !== generation.current || useUserStore.getState().user?.id !== owner) return;
        try { assertExecutionSessionSnapshot(session, owner, workoutClockSnapshot()); apply(session, current); }
        catch (err) { setError(toUserMessage(err, "Не удалось проверить сохранённое выполнение")); setReady(false); }
      },
      error: (err: unknown) => { if (current === generation.current) setError(toUserMessage(err, "Не удалось обновить тренировку")); },
    });
    return () => subscription.unsubscribe();
  }, [apply, client, enabled, owner, ready]);

  const act = useCallback(async (action: TransitionInput["action"], stepId: string, values?: ExecutionValues, undoActionId?: string, expectedRevision?: number) => {
    if (!enabled || !owner || !client || busyRef.current) return false;
    const state = useWorkoutStore.getState();
    if (!state.execution) return false;
    const confirmedAt = workoutClockSnapshot();
    const actionId = crypto.randomUUID();
    const current = generation.current;
    busyRef.current = true; setBusy(true); setError(null);
    try {
      const result = await commitExecutionAction({ owner, clientWorkoutId: client, actionId, stepId, action, confirmedAt,
        values, undoActionId, expectedRevision: expectedRevision ?? state.execution.revision, autoAdvance: preference.current });
      const sameSession = current === generation.current && useUserStore.getState().user?.id === owner && useWorkoutStore.getState().clientWorkoutId === client;
      if (result.accepted && sameSession) editing.current = false;
      const applied = apply(result.session, current);
      if (result.accepted && sameSession) {
        sync();
        if (!applied) void reload();
        return true;
      }
      return false;
    } catch (err) {
      if (current === generation.current) { setError(toUserMessage(err, "Не удалось сохранить результат. Повторите действие")); void reload(); }
      return false;
    } finally { if (current === generation.current) { busyRef.current = false; setBusy(false); } }
  }, [apply, client, enabled, owner, reload, sync]);
  const restAction = useCallback(async (deltaSeconds?: number) => {
    if (!owner || !client || busyRef.current) return;
    const rest = useWorkoutStore.getState().execution?.progress.rest;
    if (!rest) return;
    const current = generation.current;
    busyRef.current = true; setBusy(true); setError(null);
    try {
      const session = await changeExecutionRest({ owner, clientWorkoutId: client, actionId: crypto.randomUUID(), transitionId: rest.transitionId,
        now: workoutClockSnapshot(), deltaSeconds, autoAdvance: preference.current && !editing.current });
      apply(session, current);
    } catch (err) { if (current === generation.current) setError(toUserMessage(err, "Не удалось изменить отдых")); }
    finally { if (current === generation.current) { busyRef.current = false; setBusy(false); } }
  }, [apply, client, owner]);
  const startTimer = useCallback(async (seconds: number) => {
    if (!owner || !client || busyRef.current || seconds === 0) return false;
    const current = generation.current;
    busyRef.current = true; setBusy(true); setError(null);
    try {
      const session = await startExecutionTimer(owner, client, crypto.randomUUID(), seconds, workoutClockSnapshot());
      return apply(session, current);
    } catch (err) {
      if (current === generation.current) setError(toUserMessage(err, "Не удалось запустить таймер"));
      return false;
    } finally { if (current === generation.current) { busyRef.current = false; setBusy(false); } }
  }, [apply, client, owner]);
  const show = useCallback(async (stepId: string) => {
    if (!owner || !client || busyRef.current) return;
    if (useWorkoutStore.getState().execution?.viewStepId === stepId) return;
    if (editing.current && useWorkoutStore.getState().execution?.viewStepId !== stepId && !await confirmAction("Введённые данные ещё не записаны. Перейти к другому подходу?")) return;
    if (busyRef.current) return;
    const current = generation.current;
    busyRef.current = true; setBusy(true);
    try {
      const session = await showExecutionStep(owner, client, stepId);
      if (current === generation.current) editing.current = false;
      apply(session, current);
    }
    catch (err) { if (current === generation.current) setError(toUserMessage(err, "Не удалось открыть шаг")); }
    finally { if (current === generation.current) { busyRef.current = false; setBusy(false); } }
  }, [apply, owner, client]);
  const prepareModal = useCallback(async () => {
    if (editing.current && !await confirmAction("Введённые данные ещё не записаны. Открыть редактор подхода?")) return false;
    editing.current = false;
    return true;
  }, []);
  const finish = useCallback(async (rpe: number, aiNotes: string | null) => {
    if (!owner || !client) throw new Error("Откройте тренировку заново");
    const current = generation.current;
    const session = await finishExecutionSession({ owner, clientWorkoutId: client, actionId: crypto.randomUUID(), now: workoutClockSnapshot(), rpe, aiNotes });
    apply(session, current); sync(); return session.workout;
  }, [apply, owner, client, sync]);
  const steps = useMemo(() => enabled && plan?.exercises.length ? buildExecutionSteps(plan) : [], [enabled, plan]);
  const viewed = steps.find(step => step.id === execution?.viewStepId) ?? steps.find(step => step.id === execution?.progress.cursor) ?? null;
  const next = steps.find(step => step.id === execution?.progress.cursor) ?? null;
  // A committed adjustment can move the clock anchor ahead of the last repaint.
  return { ready, busy, error, clock: workoutClockSnapshot(), execution, steps, viewed, next, act, restAction, startTimer, show, finish, prepareModal,
    markEditing: (value: boolean) => { editing.current = value; }, reload };
}
export type WorkoutExecutionController = ReturnType<typeof useWorkoutExecution>;
