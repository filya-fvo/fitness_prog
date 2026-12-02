import { expect, test } from "@playwright/test";

import { acceptedLegalStatus } from "./legal-fixture";

const userId = "11111111-1111-4111-8111-111111111111";

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 1100 });
  await page.addInitScript(() => localStorage.setItem("fitness_jwt", "program-filters-e2e"));
  await page.route("**/users/me", (route) => route.fulfill({ json: {
    id: userId, telegram_id: null, username: "qa", auth_email: "qa@example.test",
    anthropometry: { sex: "male" }, goals: { onboarding_completed: true, limitations: ["no_knee"] },
    subscription_status: "free", stars_balance: 0, onboarding_completed: true,
    legal_status: acceptedLegalStatus(userId),
  } }));
  await page.route(/\/(?:programs(?:\/mine)?|exercises)(?:\?|$)/, (route) => {
    if (route.request().resourceType() === "document") return route.continue();
    return route.fulfill({ json: { items: [], total: 0, page: 1, page_size: 200 } });
  });
  await page.goto("/programs");
  await page.getByRole("button", { name: "Все программы", exact: true }).click();
  await expect(page.getByRole("button", { name: "Мужчинам", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("keeps the deliberate all-sex selection when reopening the catalog", async ({ page }) => {
  await page.getByRole("button", { name: "Сбросить фильтры" }).click();
  await expect(page.getByRole("button", { name: "Для всех" })).toHaveAttribute("aria-pressed", "true");
  await page.goto("/train");
  await page.goto("/programs");
  await expect(page.getByText("Нет программ по выбранным фильтрам.", { exact: false })).toBeVisible();
  const filters = page.getByRole("button", { name: /^Фильтры/ });
  if (await filters.getAttribute("aria-expanded") === "false") await filters.click();
  await expect(page.getByRole("button", { name: "Для всех" })).toHaveAttribute("aria-pressed", "true");
});

test("lists the selected level and limitations in the collapsed filter summary", async ({ page }) => {
  await page.getByRole("button", { name: "Новичок", exact: true }).click();
  const filters = page.getByRole("button", { name: /^Фильтры/ });
  if (await filters.getAttribute("aria-expanded") === "false") await filters.click();
  await page.getByRole("button", { name: "Только с учётом моих ограничений", exact: true }).click();
  if (await filters.getAttribute("aria-expanded") === "true") await filters.click();
  await expect(page.getByRole("button", { name: /Фильтры.*Новичок.*С учётом ограничений/ })).toBeVisible();
});
