import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "@/db/schema";
import { enqueueProfileUpdate, readQueuedProfileUpdateDraft } from "@/db/syncQueue";
import { useUserStore } from "@/store/userStore";

const owner = "11111111-1111-4111-8111-111111111111";

beforeEach(async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  await db.open();
  useUserStore.setState({ user: { id: owner, subscription_status: "free", onboarding_completed: true } });
});

afterEach(async () => {
  vi.restoreAllMocks();
  useUserStore.setState({ user: null });
  await db.delete();
  vi.unstubAllGlobals();
});

it("keeps the previous queued profile update when writing its replacement fails", async () => {
  const saved = { anthropometry: { height_cm: 180 } };
  await enqueueProfileUpdate(saved);
  const previous = await db.syncQueue.toArray();
  vi.spyOn(db.syncQueue, "add").mockRejectedValueOnce(new Error("IndexedDB write failed"));

  await expect(enqueueProfileUpdate({ goals: { auto_advance_exercises: false } }))
    .rejects.toThrow("IndexedDB write failed");

  expect(await db.syncQueue.toArray()).toEqual(previous);
  expect(readQueuedProfileUpdateDraft(owner)).toEqual(saved);
});

it("coalesces concurrent profile edits without dropping either field", async () => {
  await Promise.all([
    enqueueProfileUpdate({ anthropometry: { height_cm: 180 } }),
    enqueueProfileUpdate({ goals: { auto_advance_exercises: false } }),
  ]);

  const [pending, ...duplicates] = await db.syncQueue.toArray();
  expect(duplicates).toEqual([]);
  expect(pending.payload).toEqual({
    anthropometry: { height_cm: 180 },
    goals: { auto_advance_exercises: false },
  });
  expect(readQueuedProfileUpdateDraft(owner)).toEqual(pending.payload);
});

it("keeps the durable queue usable when the separate draft cache is unavailable", async () => {
  vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw new Error("Draft cache quota exceeded");
  });
  const patch = { goals: { auto_advance_exercises: false } };

  await expect(enqueueProfileUpdate(patch)).resolves.toBeUndefined();

  expect(await db.syncQueue.toArray()).toMatchObject([{ ownerUserId: owner, payload: patch }]);
});
