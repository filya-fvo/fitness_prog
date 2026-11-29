import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it } from "vitest";
import * as measurements from "./bodyMeasurements";
import { db } from "./schema";

const owner = "11111111-1111-4111-8111-111111111111";
const otherOwner = "22222222-2222-4222-8222-222222222222";
const date = "2026-11-28";

beforeEach(async () => { await db.open(); });

afterEach(async () => {
  measurements.installMeasurementPendingDates();
  await db.delete();
});

it("keeps a local measurement pending and protected after the platform adopts it", async () => {
  await measurements.putCachedBodyMeasurement(owner, { date, weight_kg: 73, sources: {} });
  let pending = [date];
  measurements.installMeasurementPendingDates(async userId => userId === owner ? pending : []);
  expect(await measurements.getPendingBodyMeasurementDates(owner)).toEqual(new Set([date]));
  expect(await measurements.getPendingBodyMeasurementDates(otherOwner)).toEqual(new Set());

  await measurements.cacheServerBodyMeasurements(owner, []);
  await measurements.cacheServerBodyMeasurementForDate(owner, date, { date, weight_kg: 72, sources: {} });
  expect(await measurements.readCachedBodyMeasurementForDate(owner, date)).toMatchObject({ weight_kg: 73 });

  pending = [];
  expect(await measurements.getPendingBodyMeasurementDates(owner)).toEqual(new Set());
  await measurements.cacheServerBodyMeasurements(owner, [{ date, weight_kg: 74, sources: {} }]);
  expect(await measurements.readCachedBodyMeasurementForDate(owner, date)).toMatchObject({ weight_kg: 74 });
});

it("does not restore a deleted date from an older server projection", async () => {
  measurements.installMeasurementPendingDates(async userId => userId === owner ? [date] : []);
  const oldMeasurement = { date, weight_kg: 73, sources: {} };

  await measurements.cacheServerBodyMeasurementForDate(owner, date, oldMeasurement);
  expect(await measurements.readCachedBodyMeasurementForDate(owner, date)).toBeNull();
  await measurements.cacheServerBodyMeasurements(owner, [oldMeasurement]);
  expect(await measurements.readCachedBodyMeasurementForDate(owner, date)).toBeNull();
});
