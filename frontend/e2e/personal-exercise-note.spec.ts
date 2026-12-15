import { expect, test } from "@playwright/test";

import { acceptedLegalStatus } from "./legal-fixture";

const owner = "5bc6630c-e4ea-42e6-9fe5-bade731cabca";
const workoutId = "09247f82-31d4-4525-ac9a-ede49d3b147b";
const exerciseId = "cd82d8c6-bc88-49df-836f-28d0ae91b061";

test("personal exercise note can be saved during a workout and read after reload", async ({ page, context }) => {
  await page.clock.setFixedTime(new Date("2026-09-10T12:00:00Z"));
  await page.addInitScript(() => localStorage.setItem("fitness_jwt", "exercise-note-e2e"));
  await page.route("**/users/me", (route) => route.fulfill({
    json: {
      id: owner, telegram_id: null, username: "exercise-note-qa", auth_email: null, anthropometry: {},
      goals: { onboarding_completed: true }, subscription_status: "free", onboarding_completed: true,
      legal_status: acceptedLegalStatus(owner),
    },
  }));
  await page.route(`**/workouts/${workoutId}`, (route) => route.fulfill({
    json: {
      id: workoutId, user_id: owner, scheduled_date: "2026-09-10", status: "planned",
      started_at: "2026-09-10T11:50:00Z", completed_at: null,
      title: "Тренировка с заметками", workout_type: "custom", sets: [],
      plan: { exercises: [{ exercise_id: exerciseId, order: 1, target_sets: 3, target_reps: "10", rest_sec: 60, name_ru: "Тяга блока" }] },
    },
  }));
  await page.route(/\/exercises(?:\?|$)/, (route) => route.fulfill({
    json: {
      items: [{ id: exerciseId, name_ru: "Тяга блока", muscle_group: "back", equipment: "machine", difficulty: 2 }],
      total: 1, page: 1, page_size: 200,
    },
  }));
  let note = "";
  let reads = 0;
  const writes: unknown[] = [];
  await page.route(`**/exercises/${exerciseId}/my-note`, (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON() as { note: string };
      writes.push(body);
      if (writes.length === 1) return route.fulfill({ status: 500, json: { detail: "Synthetic save failure" } });
      note = body.note;
    } else {
      reads += 1;
    }
    return route.fulfill({ json: { note } });
  });

  await page.goto(`/workouts/active/${workoutId}`);
  await expect(page.getByRole("heading", { name: "Тренировка с заметками" })).toBeVisible();
  await page.getByRole("button", { name: "Добавить личную заметку" }).click();
  const value = "Сиденье на 4, нейтральная рукоять";
  const field = page.getByRole("textbox", { name: "Личная заметка" });
  await field.fill(value);
  const save = page.getByRole("button", { name: "Сохранить заметку" });
  await save.click();
  await expect(page.getByRole("alert")).toContainText("Сервис временно недоступен");
  await expect(field).toHaveValue(value);

  await context.setOffline(true);
  await expect(save).toBeDisabled();
  await expect(field).toHaveValue(value);
  expect(writes).toEqual([{ note: value }]);
  await context.setOffline(false);
  await expect(save).toBeEnabled();

  await save.click();
  await expect(page.getByText(value, { exact: true })).toBeVisible();
  expect(writes).toEqual([{ note: value }, { note: value }]);
  const previouslyRead = reads;
  await page.reload();
  await expect(page.getByText(value, { exact: true })).toBeVisible();
  expect(reads).toBeGreaterThan(previouslyRead);
});
