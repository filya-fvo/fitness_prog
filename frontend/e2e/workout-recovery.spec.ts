import { acceptedLegalStatus } from "./legal-fixture";
import { expect, test } from "@playwright/test";

import { expectMinimumTouchTarget } from "./touch-targets";

const WORKOUT_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const EXERCISE_ID = "33333333-3333-4333-8333-333333333333";

for (const needsConsent of [false, true]) {
test(`server-only active workout deep link is restored and cached${needsConsent ? " after legal confirmation" : ""}`, async ({ page }) => {
  let legalAccepted = !needsConsent;
  const legalStatus = () => {
    const status = acceptedLegalStatus(USER_ID);
    return { ...status, accepted: legalAccepted, documents: status.documents.map((doc) => ({ ...doc, accepted_at: legalAccepted ? doc.accepted_at : null })) };
  };
  await page.route("**/legal/status", (route) => route.fulfill({ json: legalStatus() }));
  await page.route("**/legal/accept", (route) => { legalAccepted = true; return route.fulfill({ json: legalStatus() }); });
  let workoutRequests = 0;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date("2026-08-20T12:00:00Z"));

  await page.addInitScript(() => {
    localStorage.setItem("fitness_jwt", "e2e-token");
  });
  await page.route("**/users/me", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
legal_status: legalStatus(),
        id: USER_ID,
        telegram_id: null,
        username: "e2e-user",
        auth_email: "e2e@example.test",
        anthropometry: {},
        goals: { onboarding_completed: true },
        subscription: { tier: "plus", active: true, sources: ["qa"], valid_until: null },
        subscription_status: "plus",
        stars_balance: 0,
        onboarding_completed: true,
      }),
    });
  });
  await page.route(`**/workouts/${WORKOUT_ID}`, async (route) => {
    workoutRequests += 1;
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        id: WORKOUT_ID,
        user_id: USER_ID,
        program_id: null,
        scheduled_date: "2026-08-10",
        status: "planned",
        ai_notes: null,
        rpe: null,
        started_at: "2026-08-10T10:00:00Z",
        completed_at: null,
        title: "Восстановленная тренировка",
        workout_type: "custom",
        plan: {
          title: "Восстановленная тренировка",
          workout_type: "custom",
          exercises: [
            {
              exercise_id: EXERCISE_ID,
              order: 1,
              target_sets: 3,
              target_reps: "10",
              rest_sec: 60,
              name_ru: "Тестовый жим",
            },
          ],
        },
        duration_sec: null,
        sets: [],
      }),
    });
  });
  await page.route(/\/exercises(?:\?|$)/, async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        items: [
          {
            id: EXERCISE_ID,
            name_ru: "Тестовый жим",
            muscle_group: "грудь",
            equipment: "гантели",
            description: "Тест",
            technique: "Подконтрольное движение",
            common_mistakes: null,
            difficulty: 2,
            video_url: null,
            animation_url: "/exercise-gifs/0158-7saC5zz.gif",
            thumbnail_url: null,
            media_duration_sec: null,
            media_source: "none",
            tags: [],
          },
        ],
        total: 1,
        page: 1,
        page_size: 200,
      }),
    });
  });
  await page.route(`**/workouts/exercises/${EXERCISE_ID}/progress**`, async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        exercise_id: EXERCISE_ID,
        period_start: "2025-08-19",
        period_end: "2026-08-18",
        points: [
          {
            date: "2026-08-12", weight: 82.5, total_weight: 82.5, reps: 8,
            estimated_1rm: 104.5, weight_mode: "total", phase: "medium",
          },
          {
            date: "2026-08-18", weight: 87.5, total_weight: 87.5, reps: 6,
            estimated_1rm: 105, weight_mode: "total", phase: "heavy",
          },
        ],
        summary: {
          total_weight: { latest: 87.5, best: 87.5, change: 5 },
          estimated_1rm: { latest: 105, best: 105, change: 0.5 },
        },
        diary: [{
          workout_id: "44444444-4444-4444-8444-444444444442",
          date: "2026-08-18",
          phase: "heavy",
          sets: [
            { set_number: 1, reps: 6, weight: 85, total_weight: 85, weight_mode: "total" },
            { set_number: 2, reps: 6, weight: 87.5, total_weight: 87.5, weight_mode: "total" },
          ],
        }],
        next_diary_cursor: null,
      }),
    });
  });

  await page.goto(`/?startapp=workout_${WORKOUT_ID}`);
  if (needsConsent) {
    const gate = page.getByRole("dialog", { name: "Документы FilFit" });
    await expect(gate).toBeVisible();
    for (const checkbox of await gate.getByRole("checkbox").all()) await checkbox.check();
    await gate.getByRole("button", { name: "Подтвердить и продолжить" }).click();
    await expect(gate).toBeHidden();
  }
  await expect(page.getByRole("heading", { name: "Восстановленная тренировка" })).toBeVisible();
  await expect(page.getByText("Тестовый жим", { exact: true })).toBeVisible();
  await expect(page.getByText("Таймер тренировки").locator("../..")).toHaveClass(/app-card/);
  await expect(page.locator("article").filter({ has: page.getByRole("heading", { name: "Тестовый жим" }) })).toHaveClass(/app-card/);
  await expect(page.getByRole("button", { name: /Развернуть медиа и технику/ })).toBeVisible();
  await expect(page.getByRole("img", { name: "Тестовый жим" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Основная навигация" })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/workouts/active/${WORKOUT_ID}$`));
  expect(workoutRequests).toBe(1);

  await page.setViewportSize({ width: 320, height: 700 });
  const exercise = page.getByRole("navigation", { name: "Упражнения тренировки" })
    .getByRole("button", { name: "1. Тестовый жим", exact: true });
  await expect(exercise).toHaveText("1");
  for (const name of ["Зал", "1. Тестовый жим", "ИИ", "Ещё"]) {
    await expectMinimumTouchTarget(page.getByRole("button", { name, exact: true }));
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });

  await page.getByRole("button", { name: /Развернуть медиа и технику/ }).click();
  const mediaChoices = page.getByRole("group", { name: "Материалы", exact: true });
  await expect(mediaChoices.getByRole("button", { name: "Фото", exact: true })).toBeVisible();
  await mediaChoices.getByRole("button", { name: "Анимация", exact: true }).click();
  await expect(page.getByRole("img", { name: "Тестовый жим", exact: true })).toHaveAttribute("src", /0158-7saC5zz\.gif/);
  await mediaChoices.getByRole("button", { name: "Видео", exact: true }).click();
  await expect(page.getByText("Видео-инструкция для этого упражнения пока не добавлена.")).toBeVisible();
  await mediaChoices.getByRole("button", { name: "Фото", exact: true }).click();
  await expect(page.getByText("Дневник", { exact: true })).toBeVisible();
  await expect(page.getByText("87.5 кг × 6 повт.")).toBeVisible();
  await page.getByRole("button", { name: /Динамика веса/ }).click();
  const progressDialog = page.getByRole("dialog", { name: "Динамика веса" });
  await expect(progressDialog).toBeVisible();
  await expect(progressDialog.getByRole("button", { name: "Месяц" })).toBeVisible();
  await expect(progressDialog.getByRole("img", { name: "Динамика рабочих весов упражнения" })).toBeVisible();
  await expect(progressDialog.getByRole("table", { name: "Табличные данные динамики упражнения" })).toBeVisible();
  await expect(progressDialog.getByRole("columnheader", { name: "1ПМ" })).toBeVisible();
  if (process.platform === "win32") {
    await expect(progressDialog).toHaveScreenshot("exercise-progress-dialog-mobile.png", {
      animations: "disabled",
    });
  }
  await page.setViewportSize({ width: 320, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(progressDialog).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Восстановленная тренировка" })).toBeVisible();

  await page.getByRole("button", { name: "Заменить", exact: true }).click();
  const replaceDialog = page.getByRole("dialog", { name: "Замена упражнения" });
  await expect(replaceDialog).toBeVisible();
  await expect(replaceDialog).toHaveClass(/app-card-hero/);
  await expect(replaceDialog.getByRole("button", { name: "Закрыть" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(replaceDialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Заменить", exact: true })).toBeFocused();

  await page.reload();
  await expect(page.getByRole("heading", { name: "Восстановленная тренировка" })).toBeVisible();
  expect(workoutRequests).toBe(1);

  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "onLine", {
      configurable: true,
      get: () => false,
    });
  });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Восстановленная тренировка" })).toBeVisible();
  await expect(page.getByText("Войдите по email")).toHaveCount(0);
  await expect(page.getByText(/Нет сети/).first()).toBeVisible();
  expect(workoutRequests).toBe(1);

  await page.getByRole("button", { name: "Ещё", exact: true }).click();
  await page.getByRole("button", { name: "Добавить +" }).click();
  const addSetDialog = page.getByRole("dialog", { name: "Добавить подход" });
  await expect(addSetDialog).toHaveClass(/app-card-hero/);
  await expect(addSetDialog.getByRole("button", { name: "Применить" })).toHaveClass(/app-gradient-action/);
  if (process.platform === "win32") {
    await expect(addSetDialog).toHaveScreenshot("add-set-weight-picker-mobile.png", { animations: "disabled" });
  }
  await page.keyboard.press("Escape");
  await expect(addSetDialog).toHaveCount(0);
});
}

test("exercise catalog renders progressively", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("fitness_jwt", "e2e-token");
  });
  await page.route("**/users/me", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
legal_status: acceptedLegalStatus(USER_ID),
        id: USER_ID,
        telegram_id: null,
        username: "e2e-user",
        auth_email: "e2e@example.test",
        anthropometry: {},
        goals: { onboarding_completed: true },
        subscription_status: "free",
        stars_balance: 0,
        onboarding_completed: true,
      }),
    });
  });
  await page.route(/\/exercises(?:\?|$)/, async (route) => {
    const items = Array.from({ length: 25 }, (_, index) => ({
      id: `33333333-3333-4333-8333-${String(index + 1).padStart(12, "0")}`,
      name_ru: `Упражнение ${index + 1}`,
      muscle_group: index % 2 ? "спина" : "грудь",
      equipment: "гантели",
      description: `Описание ${index + 1}`,
      technique: "Подконтрольное движение",
      common_mistakes: null,
      difficulty: 2,
      video_url: null,
      animation_url: index === 0 ? "/exercise-gifs/0043-qXTaZnJ.gif" : null,
      thumbnail_url: null,
      media_duration_sec: null,
      media_source: "none",
      tags: [],
    }));
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ items, total: items.length, page: 1, page_size: 200 }),
    });
  });

  await page.goto("/workouts");
  await expect(page.getByText("Найдено упражнений: 25")).toBeVisible();
  await expect(page.locator("article")).toHaveCount(20);
  await expect(page.locator("article").first()).toHaveClass(/app-card-indigo/);
  await expect(page.locator('img[src="/exercise-thumbnails/0043-qXTaZnJ.png"]')).toBeVisible();
  if (process.platform === "win32") {
    await expect(page.locator("article").first()).toHaveScreenshot("exercise-card-static-thumbnail.png", {
      animations: "disabled",
    });
  }
  const chestGroup = page.getByRole("button", { name: "грудь", exact: true });
  await expect(chestGroup).toHaveClass(/app-card-ocean/);
  await chestGroup.click();
  await expect(chestGroup).toHaveClass(/app-card-ember/);
  await chestGroup.click();
  await page.getByRole("button", { name: "Выбрать в тренировку" }).first().click();
  const selectedAction = page.getByRole("button", { name: "Выбрано · убрать" }).first();
  expect(await selectedAction.evaluate((element) => getComputedStyle(element).backgroundImage)).toContain("linear-gradient");
  await page.getByRole("button", { name: /Упражнение 1/ }).first().click();
  const detail = page.getByRole("dialog", { name: "Упражнение 1" });
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "Анимация", exact: true }).click();
  await expect(detail.getByRole("img", { name: "Упражнение 1" })).toBeVisible();
  await detail.getByRole("button", { name: "Видео", exact: true }).click();
  await expect(detail.getByText("Видео-инструкция для этого упражнения пока не добавлена.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
  await page.getByRole("button", { name: /Показать ещё · осталось 5/ }).click();
  await expect(page.locator("article")).toHaveCount(25);
});

for (const offline of [false, true]) {
  test(`legacy ${offline ? "offline" : "online"} completion keeps its confirmation time and AI coach runs only on request`, async ({ page, context }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const completedAt = "2026-08-20T20:55:00.000Z";
    await page.clock.setFixedTime(new Date(completedAt));
    const startedAt = "2026-08-20T20:45:00.000Z";
    let aiRequests = 0;
    let completionPayload: Record<string, unknown> | null = null;
    const workout = {
      id: WORKOUT_ID,
      user_id: USER_ID,
      program_id: null,
      scheduled_date: "2026-08-20",
      status: "planned",
      ai_notes: null,
      rpe: null,
      started_at: startedAt,
      completed_at: null,
      title: "Итоговая тренировка",
      workout_type: "custom",
      plan: {
        title: "Итоговая тренировка",
        workout_type: "custom",
        exercises: [
          {
            exercise_id: EXERCISE_ID,
            order: 1,
            target_sets: 2,
            target_reps: "10",
            rest_sec: 60,
            name_ru: "Тестовый жим",
          },
        ],
      },
      duration_sec: null,
      sets: [],
    };

    await page.addInitScript(() => localStorage.setItem("fitness_jwt", "e2e-token"));
    await page.route("**/users/me", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
  legal_status: acceptedLegalStatus(USER_ID),
          id: USER_ID,
          telegram_id: null,
          username: "e2e-user",
          auth_email: "e2e@example.test",
          anthropometry: {},
          goals: { onboarding_completed: true },
          subscription_status: "free",
          stars_balance: 0,
          onboarding_completed: true,
        }),
      }),
    );
    await page.route(`**/workouts/${WORKOUT_ID}`, (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify(workout) }),
    );
    await page.route(`**/workouts/${WORKOUT_ID}/complete`, async (route) => {
      completionPayload = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          ...workout,
          status: "completed",
          rpe: 7,
          completed_at: completionPayload.completed_at ?? new Date().toISOString(),
          duration_sec: completionPayload.duration_sec ?? 600,
        }),
      });
    });
    await page.route(/\/exercises(?:\?|$)/, (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          items: [
            {
              id: EXERCISE_ID,
              name_ru: "Тестовый жим",
              muscle_group: "грудь",
              equipment: "гантели",
              description: "Тест",
              technique: "Подконтрольное движение",
              common_mistakes: null,
              difficulty: 2,
              video_url: null,
              animation_url: null,
              thumbnail_url: null,
              media_duration_sec: null,
              media_source: "none",
              tags: [],
            },
          ],
          total: 1,
          page: 1,
          page_size: 200,
        }),
      }),
    );
    await page.route("**/workouts/history", (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify({ items: [], total: 0 }) }),
    );
    await page.route("**/ai/chat", async (route) => {
      aiRequests += 1;
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          session_id: "44444444-4444-4444-8444-444444444444",
          reply: "Вы сохранили 2 запланированных подхода и честно отметили нагрузку. Возвращайтесь к плану в комфортном темпе.",
          source: "local",
          remaining_requests: 9,
        }),
      });
    });

    await page.goto(`/workouts/active/${WORKOUT_ID}`);
    await expect(page.getByRole("heading", { name: "Итоговая тренировка" })).toBeVisible();
    await page.getByText("Завершить тренировку", { exact: true }).click();
    const finishDialog = page.getByRole("dialog", { name: "Завершить тренировку" });
    await expect(finishDialog).toHaveClass(/app-card-hero/);
    await expect(finishDialog.getByRole("button", { name: /Завершить · тяжесть 7\/10/ })).toHaveClass(/app-gradient-action/);
    if (offline) await context.setOffline(true);
    await page.getByRole("button", { name: /Завершить · тяжесть 7\/10/ }).click();

    await expect(page.getByRole("heading", { name: "Тренировка завершена" })).toBeVisible();
    await expect(page.getByRole("button", { name: "К прогрессу" })).toHaveClass(/app-gradient-action/);
    await expect(page.getByLabel("Итоги тренировки").getByText("0/1")).toBeVisible();
    await expect(page.getByLabel("Итоги тренировки").getByText("0/2")).toBeVisible();
    await expect(page.getByText(/Выполненный объём уже учтён/)).toBeVisible();
    expect(aiRequests).toBe(0);
    if (offline) {
      expect(completionPayload).toBeNull();
      await page.clock.setFixedTime(new Date("2026-08-21T08:00:00.000Z"));
      await context.setOffline(false);
    }
    await expect.poll(() => completionPayload).toEqual({
      execution_version: 1, completed_at: completedAt, duration_sec: 600, rpe: 7, ai_notes: null,
    });

    await page.getByRole("button", { name: "Получить комментарий ИИ" }).click();
    await expect(page.getByText(/Возвращайтесь к плану в комфортном темпе/)).toBeVisible();
    expect(aiRequests).toBe(1);
    const progressButton = page.getByRole("button", { name: "К прогрессу" });
    await progressButton.scrollIntoViewIfNeeded();
    const bottomGap = await progressButton.evaluate(
      (element) => window.innerHeight - element.getBoundingClientRect().bottom,
    );
    expect(bottomGap).toBeGreaterThanOrEqual(20);
  });
}
