import type { AuthUser } from "@/api/auth";
import { db } from "@/db/schema";
import { activeTopologyKey } from "./workoutExecution";
import { adoptHabitHistory } from "@/utils/habits";

function profileDraftKey(userId: string): string {
  return `fitness_profile_draft_v2:${userId}`;
}

/** Move device-only/offline rows after the server merged an old email user into Telegram. */
export async function adoptMergedLocalData(user: AuthUser): Promise<void> {
  const oldIds = (user.merged_from_user_ids || []).filter((id) => id !== user.id);
  if (!oldIds.length) return;

  await db.transaction(
    "rw",
    [db.workouts, db.sessions, db.syncQueue, db.workoutIdMap, db.bodyMeasurements, db.meta],
    async () => {
      const transferredSessions: { oldId: string; clientId: string }[] = [];
      const sourceIds = new Set(oldIds);
      await db.sessions.where("ownerUserId").anyOf([user.id, ...sourceIds]).filter((session) => {
        if (session.workout.user_id !== session.ownerUserId) return false;
        const execution = session.execution;
        if (execution?.progress?.rest && execution.progress.rest.owner !== execution.owner) return false;
        if (session.ownerUserId !== user.id) return !execution || execution.owner === session.ownerUserId;
        // Older clients could move the session but leave the execution owner behind.
        return sourceIds.has(execution?.owner ?? user.id);
      }).modify((session) => {
        const wasTransferred = session.ownerUserId === user.id;
        const execution = session.execution;
        const oldId = wasTransferred ? execution!.owner : session.ownerUserId;
        session.ownerUserId = user.id;
        session.workout.user_id = user.id;
        if (execution?.owner === oldId) {
          execution.owner = user.id;
          const rest = execution.progress?.rest;
          if (rest?.owner === oldId) rest.owner = user.id;
          transferredSessions.push({ oldId, clientId: session.clientId });
        }
      });
      for (const { oldId, clientId } of transferredSessions) {
        const oldKey = activeTopologyKey(oldId, clientId);
        const pending = await db.meta.get(oldKey);
        if (!pending) continue;
        const key = activeTopologyKey(user.id, clientId);
        if (await db.meta.get(key)) continue;
        await db.meta.put({ ...pending, key });
        await db.meta.delete(oldKey);
      }

      for (const oldId of sourceIds) {
        await db.workouts.where("user_id").equals(oldId).modify({ user_id: user.id });
        await db.syncQueue.where("ownerUserId").equals(oldId).modify({ ownerUserId: user.id });
        await db.workoutIdMap.where("ownerUserId").equals(oldId).modify({ ownerUserId: user.id });
        const measurements = await db.bodyMeasurements.where("ownerUserId").equals(oldId).toArray();
        for (const row of measurements) {
          await db.bodyMeasurements.delete(row.key);
          await db.bodyMeasurements.put({
            ...row,
            key: `${user.id}:${row.date}`,
            ownerUserId: user.id,
          });
        }

        const oldDraft = localStorage.getItem(profileDraftKey(oldId));
        if (oldDraft && !localStorage.getItem(profileDraftKey(user.id))) {
          localStorage.setItem(profileDraftKey(user.id), oldDraft);
        }
        localStorage.removeItem(profileDraftKey(oldId));
        adoptHabitHistory(oldId, user.id);
      }
    },
  );
}
