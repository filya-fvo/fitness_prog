import { db } from "@/db/schema";
import { useUserStore } from "@/store/userStore";
import { useWorkoutStore } from "@/store/workoutStore";
import { clearPendingInvite } from "@/utils/pendingInvite";
import { clearOtpDraft, OTP_DRAFT_LINK_KEY, OTP_DRAFT_LOGIN_KEY } from "@/utils/otpDraft";

let removePlatformData: ((owners: string[]) => Promise<void>) | undefined;

export function installAccountRemovalStorage(remove: typeof removePlatformData): void {
  removePlatformData = remove;
}

export async function removeLocalAccountData(owners: string[], clearCurrentDrafts: boolean): Promise<void> {
  const matchesOwner = (key: string) => key.split(":").some((part) => owners.includes(part));
  for (const storage of [localStorage, sessionStorage]) {
    for (let index = storage.length - 1; index >= 0; index--) {
      const key = storage.key(index);
      if (key?.startsWith("fitness") && matchesOwner(key)) storage.removeItem(key);
    }
  }
  if (clearCurrentDrafts && !useUserStore.getState().user) {
    useWorkoutStore.getState().resetSession();
    clearOtpDraft(OTP_DRAFT_LINK_KEY);
    clearOtpDraft(OTP_DRAFT_LOGIN_KEY);
    clearPendingInvite();
  }

  const { workouts, sessions, syncQueue, workoutIdMap, bodyMeasurements, workoutLoadHints, meta } = db;
  await db.transaction("rw", [workouts, sessions, syncQueue, workoutIdMap, bodyMeasurements, workoutLoadHints, meta], async () => {
    await workouts.where("user_id").anyOf(owners).delete();
    for (const table of [sessions, syncQueue, workoutIdMap, bodyMeasurements, workoutLoadHints]) {
      await table.where("ownerUserId").anyOf(owners).delete();
    }
    await meta.filter((row) => matchesOwner(row.key)).delete();
  });
  await removePlatformData?.(owners);
}
