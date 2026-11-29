import { getStoredToken } from "@/api/client";
import { saveDailyMetrics } from "@/api/dailyMetrics";
import { saveWaterLog, type WaterLogPayload } from "@/api/notifications";
import { useUserStore } from "@/store/userStore";
import { cacheHabitDay, getHabitDay, pendingCheckinDates, pendingWaterDates } from "@/utils/habits";
import { isOnline } from "@/utils/network";

let checkinSync: Promise<unknown> = Promise.resolve();
let waterSync: Promise<unknown> = Promise.resolve();
const scheduledWaterRetries = new Set<string>();

export function syncCheckin(owner: string, date: string): Promise<boolean> {
  const sync = async () => {
    if (useUserStore.getState().user?.id !== owner || !getStoredToken() || !isOnline()) return false;
    const pending = getHabitDay(date, owner);
    if (!pending.metricsPending) return true;
    await saveDailyMetrics({
      sleepMinutes: pending.sleepHours == null ? null : Math.round(pending.sleepHours * 60),
      steps: pending.steps ?? null,
      activeMinutes: pending.activeMinutes ?? null,
    }, date);
    const latest = getHabitDay(date, owner);
    if (latest.metricsRevision === pending.metricsRevision) {
      cacheHabitDay({ ...latest, metricsPending: false }, owner);
    }
    return true;
  };
  const queued = checkinSync.then(async () => navigator.locks
    ? await navigator.locks.request(`fitness:checkin:${owner}:${date}`, sync)
    : await sync());
  checkinSync = queued.catch(() => undefined);
  return queued;
}

export function syncWater(owner: string, date: string): Promise<WaterLogPayload | null> {
  const sync = async () => {
    if (useUserStore.getState().user?.id !== owner || !getStoredToken() || !isOnline()) return null;
    const pending = getHabitDay(date, owner);
    if (!pending.waterPending) return null;
    const response = await saveWaterLog({ ml: pending.waterMl, date, mode: "set", expectedOwner: owner });
    if (useUserStore.getState().user?.id !== owner || response.date !== date) return null;

    const latest = getHabitDay(date, owner);
    if (latest.waterPending && latest.waterMl === pending.waterMl) {
      cacheHabitDay({ ...latest, waterPending: false }, owner);
      window.dispatchEvent(new CustomEvent("fitness:water-updated", {
        detail: { date, ml: response.ml },
      }));
    }
    return response;
  };
  const queued = waterSync.then(async () => navigator.locks
    ? await navigator.locks.request(`fitness:water:${owner}:${date}`, sync)
    : await sync());
  waterSync = queued.catch(() => undefined);
  return queued;
}

export function retryPendingActivity(owner: string): void {
  if (!getStoredToken() || !isOnline()) return;
  for (const date of pendingCheckinDates(owner)) {
    void syncCheckin(owner, date).catch(() => {
      // Keep the edit pending until the next sync attempt.
    });
  }
  for (const date of pendingWaterDates(owner)) {
    const key = `fitness:water:${owner}:${date}`;
    if (scheduledWaterRetries.has(key)) continue;
    scheduledWaterRetries.add(key);
    void syncWater(owner, date).catch(() => {
      // Keep the edit pending until the next sync attempt.
    }).finally(() => scheduledWaterRetries.delete(key));
  }
}
