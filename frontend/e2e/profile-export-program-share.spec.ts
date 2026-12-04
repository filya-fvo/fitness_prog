import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

import { acceptedLegalStatus } from "./legal-fixture";

const owner = "5bc6630c-e4ea-42e6-9fe5-bade731cabca";
const token = "bf7c5ff2-ccdf-445a-8caf-3df180cf5272";
const copyId = "d98fd020-c354-4486-a28d-c38620ad2324";

test.beforeEach(async ({ page }) => {
  const profile = {
    id: owner,
    username: "workflows-qa",
    telegram_id: null,
    auth_email: null,
    anthropometry: {},
    goals: { onboarding_completed: true },
    subscription_status: "free",
    onboarding_completed: true,
    stars_balance: 0,
    legal_status: acceptedLegalStatus(owner),
  };
  await page.addInitScript(() => localStorage.setItem("fitness_jwt", "profile-workflows-e2e"));
  await page.route("**/users/me", (route) => route.fulfill({ json: profile }));
});

test("profile exports the selected workout and measurement CSVs", async ({ page }) => {
  const csvByKind = {
    workouts: "\uFEFFДата;Тренировка\r\n2026-09-05;День А\r\n",
    measurements: "\uFEFFДата;Вес\r\n2026-09-05;72,5\r\n",
  };
  const requests: string[][] = [];
  await page.route("**/users/me/diary-export/**", (route) => {
    const url = new URL(route.request().url());
    const kind = url.pathname.endsWith("/measurements") ? "measurements" : "workouts";
    requests.push([kind, url.searchParams.get("start") ?? "", url.searchParams.get("end") ?? ""]);
    return route.fulfill({ contentType: "text/csv; charset=utf-8", body: csvByKind[kind] });
  });

  await page.goto("/profile/settings?section=account");
  await expect(page.getByRole("heading", { name: "Скачать данные дневника" })).toBeVisible();
  await page.getByLabel("С", { exact: true }).fill("2026-09-10");
  await page.getByLabel("По", { exact: true }).fill("2026-09-01");
  await expect(page.getByRole("button", { name: "Тренировки CSV" })).toBeDisabled();
  expect(requests).toEqual([]);

  await page.getByLabel("С", { exact: true }).fill("2026-09-01");
  await page.getByLabel("По", { exact: true }).fill("2026-09-10");
  for (const [kind, button] of [["workouts", "Тренировки CSV"], ["measurements", "Замеры CSV"]] as const) {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: button }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(`filfit-${kind}-2026-09-01-2026-09-10.csv`);
    expect(await readFile(await download.path(), "utf8")).toBe(csvByKind[kind]);
  }
  expect(requests).toEqual([
    ["workouts", "2026-09-01", "2026-09-10"],
    ["measurements", "2026-09-01", "2026-09-10"],
  ]);
});

test("shared program previews the plan and copies it only on confirmation", async ({ page }) => {
  let copies = 0;
  await page.route(`**/programs/shared/${token}/preview`, (route) => route.fulfill({
    json: {
      name: "Программа от тренера",
      duration_weeks: 4,
      days: [{ name: "День А", exercises: [{ name: "Жим гантелей", sets: 3, reps: "8–12", rest_sec: 90 }] }],
    },
  }));
  await page.route(`**/programs/shared/${token}/copy`, (route) => {
    expect(route.request().method()).toBe("POST");
    copies += 1;
    return route.fulfill({ json: { id: copyId } });
  });
  await page.route((url) => url.pathname.endsWith("/programs") && url.searchParams.has("templates_only"),
    (route) => route.fulfill({ json: { items: [], total: 0 } }));
  await page.route("**/programs/mine", (route) => route.fulfill({
    json: { items: copies ? [{ id: copyId, name: "Программа от тренера", owner_id: owner, is_template: false }] : [], total: copies },
  }));

  const document = await page.goto(`/programs/shared/${token}`);
  expect(document?.ok()).toBe(true);
  expect(document?.headers()["content-type"]).toContain("text/html");
  await expect(page.getByRole("heading", { name: "Программа от тренера" })).toBeVisible();
  await expect(page.getByText("Жим гантелей · 3 × 8–12 · отдых 90 с")).toBeVisible();
  expect(copies).toBe(0);

  await page.getByRole("button", { name: "Сохранить в мои программы" }).click();
  await expect(page).toHaveURL(new RegExp(`/programs\\?view=mine&id=${copyId}$`));
  await expect(page.getByText("Программа от тренера", { exact: true })).toBeVisible();
  expect(copies).toBe(1);
});
