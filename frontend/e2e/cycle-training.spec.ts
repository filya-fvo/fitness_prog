import { acceptedLegalStatus } from "./legal-fixture";
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const USER_ID = "82222222-2222-4222-8222-222222222222";
const PROGRAM_ID = "83333333-3333-4333-8333-333333333333";
const WORKOUT_ID = "84444444-4444-4444-8444-444444444444";

async function mockHome(page: Page, sex: "female" | "male", today = new Date().toISOString().slice(0, 10), explicitTarget = false, warmupStart = false) {
  const startPayloads: Array<Record<string, unknown>> = [];
  const exercises = explicitTarget ? [{ exercise_id: "85555555-5555-4555-8555-555555555555", name_ru: "Жим лёжа", order: 1,
    target_sets: 1, rest_sec: 120, target: { kind: "weight_reps", reps_min: 8, reps_max: 12, target_weight: 40 } }] : [];
  const profile = {
legal_status: acceptedLegalStatus(USER_ID),
    id: USER_ID,
    telegram_id: null,
    username: "cycle-user",
    auth_email: null,
    anthropometry: { sex },
    goals: {
      onboarding_completed: true,
      active_program_id: PROGRAM_ID,
      active_program_started_at: today,
      active_program_next_day: 1,
      active_program_week_phase: "heavy",
      active_program_phase_source: "manual",
      cycle_training_enabled: true,
      location: "gym",
    },
    subscription_status: "free",
    stars_balance: 0,
    onboarding_completed: true,
  };

  await page.setViewportSize({ width: 393, height: 852 });
  await page.addInitScript(() => localStorage.setItem("fitness_jwt", "e2e-token"));
  await page.route("**/users/me", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify(profile),
  }));
  await page.route(/\/programs(?:\?|$)/, (route) => {
    if (route.request().resourceType() === "document") return route.continue();
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
      items: [{
        id: PROGRAM_ID,
        name: "Ж · Зал · Опытный · Всё тело",
        description: "Тест",
        target_level: "intermediate",
        duration_weeks: 8,
        structure: {
          sex: [sex],
          days_per_week: 3,
          schedule: [{ day_index: 1, name: "Всё тело", exercises: [] }],
        },
        workout_type: "strength",
        level: "intermediate",
        is_template: true,
        publication_status: "published",
        program_key: "cycle-e2e",
        version: 1,
        is_current: true,
      }],
      total: 1,
      }),
    });
  });
  await page.route(new RegExp(`/programs/${PROGRAM_ID}/start$`), async (route) => {
    const payload = route.request().postDataJSON() as Record<string, unknown>;
    startPayloads.push(payload);
    const reduced = payload.cycle_readiness === "reduce" || payload.cycle_readiness === "rest";
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        id: WORKOUT_ID,
        user_id: USER_ID,
        program_id: PROGRAM_ID,
        scheduled_date: today,
        status: warmupStart ? "planned" : "in_progress",
        started_at: new Date().toISOString(),
        title: reduced ? "Всё тело · Лёгкая" : "Всё тело · Тяжёлая",
        workout_type: "strength",
        plan: {
          exercises,
          ...(warmupStart ? { execution_version: 2, location: "home" } : {}),
          day_index: 1,
          week_phase: reduced ? "light" : "heavy",
          base_week_phase: "heavy",
          week_in_cycle: reduced ? 1 : 3,
          week_label: reduced ? "Лёгкая" : "Тяжёлая",
          week_rir: reduced ? "3–4 до отказа" : "1 до отказа",
          ...(reduced ? {
            load_adjustment: "cycle_reduce",
            load_adjustment_label: "По самочувствию: лёгкая нагрузка",
          } : {}),
        },
        sets: [],
      }),
    });
  });
  await page.route(/\/exercises(?:\?|$)/, (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ items: [], total: 0, page: 1, page_size: 200 }),
  }));
  await page.route("**/workouts/history", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ items: [], total: 0 }),
  }));
  await page.route("**/workouts/schedule/overview**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({
      requested_date: today,
      current: {
        original_date: today,
        target_date: today,
        start_time: "18:00:00",
        title: "Всё тело",
        program_id: PROGRAM_ID,
        day_index: 1,
        status: "scheduled",
        is_override: false,
        can_reschedule: true,
        reschedule_until: today,
        can_cancel: true,
        cancel_to: today,
      },
      next: null,
    }),
  }));
  await page.route("**/workouts/planned-plan**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({
      title: "Всё тело · Тяжёлая",
      workout_type: "strength",
      day_index: 1,
      week_phase: "heavy",
      base_week_phase: "heavy",
      week_in_cycle: 3,
      week_label: "Тяжёлая",
      week_rir: "1 до отказа",
      equipment: [],
      limitations: [],
      exercises,
    }),
  }));
  await page.route("**/metrics/daily**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({
      id: null,
      date: today,
      sleep_minutes: null,
      steps: null,
      active_minutes: null,
      cycle_readiness: "reduce",
      sources: {},
    }),
  }));
  await page.route("**/notifications/water**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ date: today, ml: 0, daily_target_ml: null }),
  }));

  return startPayloads;
}

for (const personal of [false, true]) {
  test(`starts a ${personal ? "personal" : "template"} program with the same warmup`, async ({ page }) => {
    const date = "2026-09-24";
    await page.clock.setFixedTime(new Date(`${date}T10:00:00+03:00`));
    const requests = await mockHome(page, "male", date, true, true);
    if (personal) {
      await page.route("**/programs/mine**", route => route.fulfill({ json: {
        items: [{ id: PROGRAM_ID, name: "Моя тренировка дома", is_template: false,
          publication_status: "published", is_current: true, version: 1, workout_type: "strength",
          structure: { location: "home", schedule: [{ day_index: 1, name: "Всё тело", exercises: [] }] } }],
        total: 1,
      } }));
    }
    await page.goto(personal ? `/programs?view=mine&id=${PROGRAM_ID}` : "/programs");
    if (personal) page.once("dialog", async dialog => {
      expect(dialog.message()).toContain("отличается от вашей анкеты");
      await dialog.accept();
    });
    await page.getByRole("button", { name: /Начать сегодня/ }).first().click();
    const title = page.getByRole("heading", { name: "Разминка", exact: true });
    await expect(title).toBeVisible();
    await expect(page.getByText("Короткая мобильность", { exact: false })).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(requests[0]).not.toHaveProperty("warmup_pending");
    await page.getByRole("button", { name: "Пропустить всё", exact: true }).click();
    await expect(title).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("region", { name: "Выполнение тренировки" })).toBeVisible();
    await expect(title).toHaveCount(0);
  });
}

test("readiness is requested at start and rest can defer without creating a workout", async ({ page }) => {
  const startPayloads = await mockHome(page, "female");
  await page.goto("/");

  await expect(page.getByText("Как цикл влияет на готовность сегодня?")).toHaveCount(0);
  await expect(page.getByText("Тяжёлая неделя", { exact: false })).toBeVisible();

  await page.getByRole("button", { name: /Начать тренировку/ }).evaluate((button) => {
    button.click();
    button.click();
  });
  const dialog = page.getByRole("dialog", { name: "Как вы себя чувствуете перед тренировкой?" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveClass(/app-card/);
  await expect(dialog.getByRole("button", { name: /Всё хорошо/ })).toHaveClass(/app-card-ocean/);
  await expect(dialog.getByRole("button", { name: /Всё хорошо/ })).toBeFocused();
  expect(startPayloads).toHaveLength(0);

  await dialog.getByRole("button", { name: /Нужно восстановление/ }).click();
  const deferButton = dialog.getByRole("button", { name: "Отложить тренировку" });
  await expect(deferButton).toBeFocused();
  await expect(deferButton).toHaveClass(/app-gradient-action/);
  await deferButton.click();
  await expect(dialog).toBeHidden();
  expect(startPayloads).toHaveLength(0);

  await page.getByRole("button", { name: /Начать тренировку/ }).click();
  await dialog.getByRole("button", { name: /Нужна лёгкая/ }).click();
  await expect.poll(() => startPayloads.length).toBe(1);
  expect(startPayloads[0].cycle_readiness).toBe("reduce");
  await expect(page).toHaveURL(new RegExp("/workouts/active/"));
  await expect(page.getByText("По самочувствию: лёгкая нагрузка")).toBeVisible();
  await expect(page.getByText("облегчённая тяжёлая фаза не считается пройденной", { exact: false })).toBeVisible();
});

test("male profile ignores an erroneous legacy cycle setting", async ({ page }) => {
  const startPayloads = await mockHome(page, "male");
  await page.goto("/");

  await page.getByRole("button", { name: /Начать тренировку/ }).click();
  await expect.poll(() => startPayloads.length).toBe(1);
  expect(startPayloads[0]).not.toHaveProperty("cycle_readiness");
  await expect(page.getByRole("dialog", { name: "Как вы себя чувствуете перед тренировкой?" })).toHaveCount(0);
});

test("short workouts preview both time options before starting today's occurrence", async ({ page }) => {
  const date = "2026-09-24";
  await page.clock.setFixedTime(new Date(`${date}T10:00:00+03:00`));
  await mockHome(page, "male", date);
  const exercise = { exercise_id: "85555555-5555-4555-8555-555555555555", name_ru: "Жим лёжа", order: 1, target_sets: 5, rest_sec: 300 };
  const fullPlan = { title: "Всё тело", execution_version: 2, day_index: 1, week_phase: "heavy", location: "gym", exercises: [exercise] };
  await page.route("**/workouts/planned-plan**", route => route.fulfill({ json: fullPlan }));
  const started: unknown[] = [];
  await page.route(`**/programs/${PROGRAM_ID}/start`, async route => {
    const body = route.request().postDataJSON();
    started.push(body);
    await route.fulfill({ json: {
      id: WORKOUT_ID, user_id: USER_ID, program_id: PROGRAM_ID, scheduled_date: date, status: "planned", sets: [],
      started_at: new Date().toISOString(),
      plan: { ...fullPlan, title: "Всё тело · короткая (30 мин)", exercises: [{ ...exercise, target_sets: 4 }] },
    } });
  });
  await page.goto("/");
  const opener = page.getByRole("button", { name: "Короткая тренировка" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Короткая тренировка" });
  await expect(dialog.getByText("2 подх.")).toBeVisible();
  expect(started).toHaveLength(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(started).toHaveLength(0);

  await opener.click();
  await dialog.getByRole("button", { name: "30 мин" }).click();
  await expect(dialog.getByText("4 подх.")).toBeVisible();
  await dialog.getByRole("button", { name: "Начать короткую" }).click();
  await expect(page).toHaveURL(/\/workouts\/active\//);
  expect(started).toMatchObject([{ scheduled_date: date, expected_original_date: date, short_workout: {
    budget_minutes: 30, exercises: [{ exercise_id: exercise.exercise_id, target_sets: 4 }],
  } }]);
});

for (const entry of [
  { path: "/train", buttonName: /Начать ·/ },
  { path: "/programs", buttonName: /Начать сегодня/ },
]) {
  test(`readiness also guards the ${entry.path} program entry point`, async ({ page }) => {
    if (entry.path === "/programs") {
      await page.clock.install({ time: new Date("2026-09-24T10:00:00+03:00") });
    }
    const startPayloads = await mockHome(page, "female", entry.path === "/programs" ? "2026-09-24" : undefined);
    await page.goto(entry.path);

    if (entry.path === "/programs") {
      await expect(page.getByRole("heading", { name: "Программы" })).toBeVisible();
      if (process.platform === "win32") {
        await expect(page).toHaveScreenshot("programs-mobile.png", { fullPage: false });
      }
      const blocking = (await new AxeBuilder({ page }).analyze()).violations.filter(
        (item) => item.impact === "critical" || item.impact === "serious",
      );
      expect(blocking, JSON.stringify(blocking, null, 2)).toEqual([]);

      for (const width of [320, 1440]) {
        await page.setViewportSize({ width, height: 852 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
      }

      await page.evaluate(() => localStorage.setItem("fitness_theme_preference", "dark"));
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      const darkBlocking = (await new AxeBuilder({ page }).analyze()).violations.filter(
        (item) => item.impact === "critical" || item.impact === "serious",
      );
      expect(darkBlocking, JSON.stringify(darkBlocking, null, 2)).toEqual([]);
    }

    await page.getByRole("button", { name: entry.buttonName }).first().click();
    const dialog = page.getByRole("dialog", { name: "Как вы себя чувствуете перед тренировкой?" });
    await expect(dialog).toBeVisible();
    expect(startPayloads).toHaveLength(0);

    await dialog.getByRole("button", { name: /Всё хорошо/ }).click();
    await expect.poll(() => startPayloads.length).toBe(1);
    expect(startPayloads[0].cycle_readiness).toBe("normal");
  });
}

test("target-only reduced-readiness start warns and explains unchanged goals in the active workout", async ({ page }) => {
  const startPayloads = await mockHome(page, "female", undefined, true);
  await page.route("**/workouts/load-hints", route => route.fulfill({ contentType: "application/json", body: JSON.stringify({ items: [] }) }));
  await page.goto("/");
  await page.getByRole("button", { name: /Начать тренировку/ }).click();
  const readiness = page.getByRole("dialog", { name: "Как вы себя чувствуете перед тренировкой?" });
  const confirmation = page.waitForEvent("dialog", { timeout: 10000 });
  await readiness.getByRole("button", { name: /Нужна лёгкая/ }).click({ noWaitAfter: true });
  const warning = await confirmation;
  expect(warning.message()).toContain("не облегчаются автоматически");
  expect(warning.message()).not.toMatch(/измените.*подготовке/);
  expect(startPayloads).toHaveLength(0);
  await warning.accept();
  await expect.poll(() => startPayloads.length).toBe(1);
  await expect(page).toHaveURL(new RegExp("/workouts/active/"));
  const banner = page.getByText("По самочувствию: лёгкая нагрузка").locator("..");
  await expect(banner).toContainText("Явные цели сохранены без снижения");
  await expect(banner).not.toContainText("План облегчён");
  await expect(banner).toContainText("Базовая фаза сохранена");
});
