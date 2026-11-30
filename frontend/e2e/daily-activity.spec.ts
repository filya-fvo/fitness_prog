import { acceptedLegalStatus } from "./legal-fixture";
import { expect, test } from "@playwright/test";

const USER_ID = "89999999-9999-4999-8999-999999999999";
const METRICS_ID = "89999999-9999-4999-8999-999999999998";

test("opening a cached check-in respects metrics cleared on another device", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("fitness_jwt", "cleared-activity-e2e"));
  await page.route("**/users/me", route => route.fulfill({ json: {
    legal_status: acceptedLegalStatus(USER_ID), id: USER_ID, username: "checkin-qa", telegram_id: null, auth_email: null,
    anthropometry: {}, goals: { onboarding_completed: true }, subscription_status: "free", stars_balance: 0,
    onboarding_completed: true,
  } }));
  await page.route("**/notifications/water**", route => route.fulfill({ json: {
    date: new URL(route.request().url()).searchParams.get("date"), ml: 750, daily_target_ml: 2500,
  } }));
  let clearedOnOtherDevice = false;
  const writes: unknown[] = [];
  await page.route("**/metrics/daily**", route => {
    const date = new URL(route.request().url()).searchParams.get("date");
    if (route.request().method() === "PUT") writes.push(route.request().postDataJSON());
    return route.fulfill({ json: {
      id: METRICS_ID, date, steps: clearedOnOtherDevice ? null : 8000,
      sleep_minutes: clearedOnOtherDevice ? null : 420, active_minutes: clearedOnOtherDevice ? null : 30,
      sources: {},
    } });
  });

  await page.goto("/activity");
  const steps = page.getByRole("region", { name: "Шаги" }).getByRole("textbox", { name: "Шаги" });
  const sleep = page.getByRole("region", { name: "Сон" }).getByLabel("Сон, часов");
  await expect(steps).toHaveValue("8000");
  await expect(sleep).toHaveValue("7");

  clearedOnOtherDevice = true;
  const refreshed = page.waitForResponse(response => response.url().includes("/metrics/daily") && response.request().method() === "GET");
  await page.reload();
  await refreshed;
  await expect(steps).toHaveValue("");
  await expect(sleep).toHaveValue("");
  await page.getByText("Дополнительно").click();
  await expect(page.getByLabel("Активность, минут")).toHaveValue("");
  expect(writes).toEqual([]);
});

test("an offline correction to an existing check-in survives reload and is synced", async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem("fitness_jwt", "offline-activity-e2e"));
  await page.route("**/users/me", route => route.fulfill({ json: {
    legal_status: acceptedLegalStatus(USER_ID), id: USER_ID, username: "checkin-qa", telegram_id: null, auth_email: null,
    anthropometry: {}, goals: { onboarding_completed: true }, subscription_status: "free", stars_balance: 0,
    onboarding_completed: true,
  } }));
  await page.route("**/notifications/water**", route => route.fulfill({ json: {
    date: new URL(route.request().url()).searchParams.get("date"), ml: 750, daily_target_ml: 2500,
  } }));
  let remoteSteps = 5000;
  const writes: number[] = [];
  await page.route("**/metrics/daily**", route => {
    const date = new URL(route.request().url()).searchParams.get("date");
    if (route.request().method() === "PUT") {
      remoteSteps = route.request().postDataJSON().steps;
      writes.push(remoteSteps);
    }
    return route.fulfill({ json: { date, steps: remoteSteps, sleep_minutes: 450, active_minutes: 35, sources: {} } });
  });
  await page.goto("/activity");
  const steps = page.getByRole("region", { name: "Шаги" }).getByRole("textbox", { name: "Шаги" });
  await expect(steps).toHaveValue("5000");
  await context.setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  const save = page.getByRole("button", { name: "Сохранить показатели" });
  await expect(save).toBeEnabled();
  await steps.fill("6500");
  await save.click();
  await expect(page.getByText("Сохранено на устройстве — синхронизируем позже")).toBeVisible();
  expect(writes).toEqual([]);
  await context.setOffline(false);
  await page.reload();
  await expect.poll(() => writes).toEqual([6500]);
  await expect(steps).toHaveValue("6500");
});

test("a rejected local check-in write keeps the edit and reports the save failure", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("fitness_jwt", "failed-activity-e2e"));
  await page.route("**/users/me", route => route.fulfill({ json: {
    legal_status: acceptedLegalStatus(USER_ID), id: USER_ID, username: "checkin-qa", telegram_id: null, auth_email: null,
    anthropometry: {}, goals: { onboarding_completed: true }, subscription_status: "free", stars_balance: 0,
    onboarding_completed: true,
  } }));
  await page.route("**/notifications/water**", route => route.fulfill({ json: {
    date: new URL(route.request().url()).searchParams.get("date"), ml: 750, daily_target_ml: 2500,
  } }));
  const writes: unknown[] = [];
  await page.route("**/metrics/daily**", route => {
    const date = new URL(route.request().url()).searchParams.get("date");
    if (route.request().method() === "PUT") writes.push(route.request().postDataJSON());
    return route.fulfill({ json: {
      id: METRICS_ID, date, steps: 5000, sleep_minutes: 420, active_minutes: 30, sources: {},
    } });
  });
  await page.goto("/activity");
  const steps = page.getByRole("region", { name: "Шаги" }).getByRole("textbox", { name: "Шаги" });
  await expect(steps).toHaveValue("5000");
  const restoreStorage = await page.evaluateHandle(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && key.startsWith("fitness_habits_v1:")) {
        throw new DOMException("Test storage quota", "QuotaExceededError");
      }
      setItem.call(this, key, value);
    };
    return () => { Storage.prototype.setItem = setItem; };
  });
  await steps.fill("6500");
  const save = page.getByRole("button", { name: "Сохранить показатели", exact: true });
  await save.click();

  await expect(page.getByText("Не удалось сохранить показатели на устройстве")).toBeVisible();
  await expect(page.getByText("Показатели сохранены", { exact: true })).toHaveCount(0);
  await expect(steps).toHaveValue("6500");
  expect(writes).toEqual([]);

  await restoreStorage.evaluate(restore => restore());
  await save.click();
  await expect(page.getByText("Показатели сохранены", { exact: true })).toBeVisible();
  expect(writes).toMatchObject([{ steps: 6500 }]);
});

test("reconnect syncs water for an earlier day while today is visible", async ({ page, context }) => {
  await page.clock.setFixedTime(new Date("2026-09-07T12:00:00+03:00"));
  await page.addInitScript(() => localStorage.setItem("fitness_jwt", "offline-water-e2e"));
  await page.route("**/users/me", route => route.fulfill({ json: {
    legal_status: acceptedLegalStatus(USER_ID), id: USER_ID, username: "water-qa", telegram_id: null, auth_email: null,
    anthropometry: {}, goals: { onboarding_completed: true }, subscription_status: "free", stars_balance: 0,
    onboarding_completed: true,
  } }));
  await page.route("**/metrics/daily**", route => route.fulfill({ json: {
    id: METRICS_ID, date: new URL(route.request().url()).searchParams.get("date"), sources: {},
  } }));
  const writes: { date: string; ml: number; mode: string; expected_owner: string }[] = [];
  const totals = new Map([["2026-09-07", 500], ["2026-09-06", 750]]);
  await page.route("**/notifications/water**", route => {
    const request = route.request();
    let date = new URL(request.url()).searchParams.get("date") ?? "2026-09-07";
    if (request.method() === "PUT") {
      const input = request.postDataJSON();
      writes.push(input);
      date = input.date;
      totals.set(date, input.ml);
    }
    return route.fulfill({ json: { date, ml: totals.get(date) ?? 0, daily_target_ml: 2500 } });
  });
  await page.goto("/activity");
  const date = page.getByLabel("Выбрать день");
  const water = page.getByLabel("Вода, мл");
  await expect(date).toHaveValue("2026-09-07");
  await expect(water).toHaveValue("500");
  await page.getByRole("button", { name: "Предыдущий день" }).click();
  await expect(water).toHaveValue("750");

  await context.setOffline(true);
  await page.getByRole("button", { name: "+250 мл", exact: true }).click();
  await expect(water).toHaveValue("1000");
  await page.getByRole("button", { name: "Следующий день" }).click();
  await expect(date).toHaveValue("2026-09-07");
  expect(writes).toEqual([]);

  await context.setOffline(false);
  await expect.poll(() => writes).toEqual([{ date: "2026-09-06", ml: 1000, mode: "set", expected_owner: USER_ID }]);
  await expect(water).toHaveValue("500");
  await page.getByRole("button", { name: "Предыдущий день" }).click();
  await expect(water).toHaveValue("1000");
});

test("a water read started before reconnect confirmation preserves the saved value", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-09-07T12:00:00+03:00"));
  const ownerKey = `fitness_habits_v1:${USER_ID}`;
  await page.addInitScript(key => {
    localStorage.setItem("fitness_jwt", "water-read-race-e2e");
    localStorage.setItem(key, JSON.stringify({
      "2026-09-07": { date: "2026-09-07", waterMl: 1000, waterPending: true, checkedIn: true },
    }));
  }, ownerKey);
  await page.route("**/users/me", route => route.fulfill({ json: {
    legal_status: acceptedLegalStatus(USER_ID), id: USER_ID, username: "water-qa", telegram_id: null, auth_email: null,
    anthropometry: {}, goals: { onboarding_completed: true }, subscription_status: "free", stars_balance: 0,
    onboarding_completed: true,
  } }));
  await page.route("**/metrics/daily**", route => route.fulfill({ json: {
    id: METRICS_ID, date: "2026-09-07", sources: {},
  } }));
  let releaseReads!: () => void;
  let releaseWrite!: () => void;
  const readsGate = new Promise<void>(resolve => { releaseReads = resolve; });
  const writeGate = new Promise<void>(resolve => { releaseWrite = resolve; });
  let reads = 0;
  let writes = 0;
  let completedReads = 0;
  let serverWater = 750;
  await page.route("**/notifications/water**", async route => {
    if (route.request().method() === "PUT") {
      writes++;
      await writeGate;
      serverWater = route.request().postDataJSON().ml;
      await route.fulfill({ json: { date: "2026-09-07", ml: serverWater, daily_target_ml: 2500 } });
    } else {
      reads++;
      const waterAtRequest = serverWater;
      await readsGate;
      await route.fulfill({ json: { date: "2026-09-07", ml: waterAtRequest, daily_target_ml: 4000 } });
      completedReads++;
    }
  });
  const readStoredWater = () => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? "{}")["2026-09-07"], ownerKey);
  try {
    await page.goto("/");
    await expect.poll(() => reads).toBeGreaterThanOrEqual(2);
    await expect.poll(() => writes).toBe(1);
    releaseWrite();
    await expect.poll(readStoredWater).toMatchObject({ waterMl: 1000, waterPending: false });
    releaseReads();
    await expect.poll(() => completedReads).toBeGreaterThanOrEqual(2);
    const waterCard = page.getByRole("button", { name: "Заполнить: Вода" });
    await expect(waterCard).toContainText("из 4 л");
    await expect.poll(readStoredWater).toMatchObject({ waterMl: 1000, waterPending: false });
    await expect(waterCard).toContainText("1 л");
  } finally {
    releaseReads();
    releaseWrite();
  }
});

test("home activity cards open the dated activity page with direct controls", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.clock.install({ time: new Date("2026-09-07T12:00:00+03:00") });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => {
    localStorage.setItem("fitness_jwt", "daily-activity-e2e-token");
    localStorage.setItem("fitness_theme_preference", "dark");
  });
  await page.route("**/users/me", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({
legal_status: acceptedLegalStatus(USER_ID),
    id: USER_ID, username: "new-user", telegram_id: null, auth_email: null,
    anthropometry: { sex: "unspecified" }, goals: { onboarding_completed: true },
    subscription_status: "free", stars_balance: 0, onboarding_completed: true,
  }) }));
  await page.route(/\/programs(?:\?|$)/, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ items: [], total: 0 }) }));
  await page.route("**/workouts/history", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ items: [], total: 0 }) }));
  await page.route("**/workouts/schedule/overview**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ requested_date: "2026-09-07", current: null, next: null }) }));
  await page.route("**/workouts/regularity**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({
    period_start: "2026-08-11", period_end: "2026-09-07", has_schedule: false, completed: 0,
    planned: 0, rescheduled_completed: 0, cancelled: 0, missed: 0, completion_pct: null,
  }) }));
  await page.route(/\/exercises(?:\?|$)/, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ items: [], total: 0, page: 1, page_size: 200 }) }));
  await page.route("**/nutrition/daily**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({
    date: "2026-09-07", totals: { calories: 1200, proteins: 90, fats: 45, carbs: 160 }, meals: {},
    targets: { complete: true, calories_target: 2400, macros: { proteins_g: 180, fats_g: 80, carbs_g: 300 } },
  }) }));
  await page.route("**/notifications/water**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ date: "2026-09-07", ml: 750, daily_target_ml: 2500 }) }));
  let savedMetrics: Record<string, unknown> | null = null;
  await page.route("**/metrics/daily**", (route) => {
    if (route.request().method() === "PUT") savedMetrics = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ date: "2026-09-07", sleep_minutes: 450, steps: 6250, active_minutes: 35, sources: {} }) });
  });

  await page.goto("/");
  const nutrition = page.getByRole("region", { name: "Питание сегодня" });
  await expect(nutrition.getByText("1 200")).toBeVisible();
  await expect(nutrition.getByText("Белки")).toBeVisible();
  await expect(nutrition.getByText("90 / 180 г")).toBeVisible();
  await expect(nutrition.getByText("Жиры")).toBeVisible();
  await expect(nutrition.getByText("Углеводы")).toBeVisible();
  await expect(nutrition.getByRole("link", { name: "Питание" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Сегодня", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Заполнить: Сон" })).toContainText("из 8 ч");
  await expect(page.getByRole("button", { name: "Заполнить: Вода" })).toContainText("из 2,5 л");
  await expect(page.getByRole("button", { name: "Заполнить: Шаги" })).toContainText("из 10 000");
  await page.getByRole("button", { name: "Заполнить: Вода" }).click();
  await expect(page).toHaveURL(/\/activity$/);
  await expect(page.getByRole("heading", { name: "Активность за день" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Вода" }).getByLabel("Вода, мл")).toHaveValue("750");
  const saveBox = await page.getByRole("button", { name: "Сохранить показатели" }).boundingBox();
  const navBox = await page.getByRole("navigation", { name: "Основная навигация" }).boundingBox();
  expect(saveBox && navBox && saveBox.y + saveBox.height <= navBox.y).toBe(true);
  await expect(page).toHaveScreenshot("activity-mobile-393-dark.png", { fullPage: true });
  await page.getByRole("region", { name: "Вода" }).getByRole("button", { name: "+250 мл" }).click();
  await expect(page.getByRole("region", { name: "Вода" }).getByLabel("Вода, мл")).toHaveValue("1000");
  await page.getByText("Дополнительно").click();
  await expect(page.getByLabel("Активность, минут")).toBeVisible();
  await page.getByRole("region", { name: "Сон" }).getByLabel("Сон, часов").fill("7,5");
  await page.getByRole("region", { name: "Шаги" }).getByRole("textbox", { name: "Шаги" }).fill("6320");
  await page.getByLabel("Активность, минут").fill("45");
  await page.getByRole("button", { name: "Сохранить показатели" }).click();
  await expect.poll(() => savedMetrics).toMatchObject({ sleep_minutes: 450, steps: 6320, active_minutes: 45 });
  await page.getByRole("button", { name: "Предыдущий день" }).click();
  await expect(page.getByRole("button", { name: "Следующий день" })).toBeEnabled();
  await page.getByRole("button", { name: "Вернуться назад" }).click();
  await expect(page).toHaveURL(/\/$/);

  await expect(page.locator(".home-media-card")).toHaveCSS("background-image", /home-training-male.webp/);
  await page.route("**/users/me", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({
legal_status: acceptedLegalStatus(USER_ID),
    id: USER_ID, username: "new-user", telegram_id: null, auth_email: null,
    anthropometry: { sex: "female" }, goals: { onboarding_completed: true },
    subscription_status: "free", stars_balance: 0, onboarding_completed: true,
  }) }));
  await page.reload();
  await expect(page.locator(".home-media-card")).toHaveCSS("background-image", /home-training-female.webp/);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/activity");
  const title = page.getByRole("heading", { name: "Активность за день" });
  await expect(title).toBeVisible();
  expect(await title.evaluate((element) => getComputedStyle(element).whiteSpace)).toBe("normal");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});
