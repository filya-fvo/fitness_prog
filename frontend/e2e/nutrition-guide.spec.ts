import { expect, test } from "@playwright/test";

import { acceptedLegalStatus } from "./legal-fixture";

const owner = "5bc6630c-e4ea-42e6-9fe5-bade731cabca";
const productId = "d98fd020-c354-4486-a28d-c38620ad2324";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("fitness_jwt", "nutrition-guide-e2e"));
  await page.route("**/users/me", (route) => route.fulfill({ json: {
    id: owner, telegram_id: null, username: "qa", auth_email: null, anthropometry: {},
    goals: { onboarding_completed: true }, subscription_status: "free", onboarding_completed: true,
    legal_status: acceptedLegalStatus(owner),
  } }));
  await page.route("**/nutrition/categories", (route) => route.fulfill({ json: { items: [], total: 0 } }));
  await page.route("**/nutrition/daily", (route) => route.fulfill({ json: {
    date: "2026-09-10", totals: { calories: 0, proteins: 0, fats: 0, carbs: 0 }, meals: {},
  } }));
});

test("opens dated ingredients from the diary and recalculates ideas as grams change", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.clock.setFixedTime(new Date("2026-09-10T12:00:00Z"));
  await page.route("**/nutrition/daily?*", (route) => route.fulfill({ json: {
    date: "2026-09-10", totals: { calories: 121, proteins: 17, fats: 5, carbs: 1.8 },
    meals: { breakfast: [{
      id: productId, user_id: owner, date: "2026-09-10", meal_type: "breakfast", product_id: productId,
      quantity_grams: 100, product: {
        id: productId, name_ru: "Творог 5%", source: "manual", calories: 121, proteins: 17, fats: 5, carbs: 1.8,
      },
    }] },
  } }));
  await page.route("**/nutrition/products?*", (route) => route.fulfill({ json: {
    total: 1, items: [{ id: "1142221f-6bbc-44a7-a05d-edca637a4026", name_ru: "Молоко 2.5%",
      source: "manual", calories: 52, proteins: 2.8, fats: 2.5, carbs: 4.7 }],
  } }));
  await page.goto("/nutrition");
  await page.getByRole("link", { name: /Что приготовить из продуктов/ }).click();
  await expect(page).toHaveURL(/\/help-center\/nutrition\?view=calculator&day=2026-09-10/);
  await page.getByText("Из дневника за выбранный день", { exact: true }).click();
  await page.getByRole("button", { name: "Творог 5%", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Граммы · Творог 5%" })).toHaveValue("100");
  await expect(page.getByText("121 ккал", { exact: true })).toBeVisible();
  await expect(page.getByText(/Не хватает: Творог 5% · 50 г/).first()).toBeVisible();
  await page.getByRole("textbox", { name: "Граммы · Творог 5%" }).fill("150");
  await expect(page.getByText("181,5 ккал", { exact: true })).toBeVisible();
  await expect(page.getByText(/Не хватает: Творог 5% · 50 г/)).toHaveCount(0);
  await page.getByRole("searchbox", { name: "Поиск в каталоге" }).fill("молоко");
  await page.getByRole("button", { name: "Найти", exact: true }).click();
  await page.getByRole("button", { name: "Молоко 2.5%", exact: true }).click();
  await expect(page.getByText("233,5 ккал", { exact: true })).toBeVisible();
  const viewport = await page.evaluate(() => ({
    width: document.documentElement.clientWidth, content: document.documentElement.scrollWidth,
  }));
  expect(viewport.content).toBeLessThanOrEqual(viewport.width);
});

test("opens recipe instructions, compares fibre, and updates a menu when a dish is replaced", async ({ page }) => {
  await page.goto("/help-center");
  await page.getByRole("link", { name: /Питание.*Подбор продуктов/ }).click();
  await page.getByRole("button", { name: "Рецепты", exact: true }).click();
  await page.getByText("Творог с малиной и йогуртом", { exact: false }).first().click();
  await expect(page.getByText("Разомните творог вилкой.")).toBeVisible();
  await page.getByRole("combobox", { name: "Порции" }).first().selectOption("2");
  await expect(page.getByText("300 г", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Клетчатка", exact: true }).click();
  await expect(page.getByRole("rowheader", { name: "Чечевица варёная" })).toBeVisible();
  await page.getByRole("button", { name: "Меню на день", exact: true }).click();
  const total = page.locator("dl").first();
  const before = await total.innerText();
  await page.getByRole("combobox", { name: "Завтрак", exact: true }).selectOption("egg-toast");
  await expect(total).not.toHaveText(before);
});
