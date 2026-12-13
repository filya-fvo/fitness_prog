import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

import { acceptedLegalStatus } from "./legal-fixture";

const catalog = JSON.parse(readFileSync(new URL("../src/features/nutrition/guide/nutritionCatalog.json", import.meta.url), "utf8")) as { recipes: unknown[] };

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
  const photo = page.locator("img[src$='cottage-berries.webp']");
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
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

test("keeps a changed weekly menu after reopening and shows its shopping list", async ({ page }) => {
  await page.goto("/help-center/nutrition");
  await page.getByRole("button", { name: "План на неделю" }).click();
  await page.getByRole("combobox", { name: "Завтрак", exact: true }).selectOption("egg-toast");
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Завтрак", exact: true })).toHaveValue("egg-toast");
  await page.getByText("Список покупок на неделю", { exact: true }).click();
  await expect(page.getByRole("list", { name: "Ингредиенты на неделю" })).toContainText("Яйцо куриное");
});

test("adds one recipe to the chosen date and meal and retries the same operation", async ({ page }) => {
  let operation: string | undefined;
  let logged = false;
  await page.route("**/nutrition/guide/recipes/cottage-berries/log", async (route) => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({
      expected_owner: owner, date: "2026-09-10", meal_type: "snack", portions: 2,
    });
    if (!operation) {
      operation = body.operation_id;
      await route.fulfill({ status: 503, json: { detail: "retry" } });
      return;
    }
    expect(body.operation_id).toBe(operation);
    logged = true;
    await route.fulfill({ json: { item_count: 1 } });
  });
  const totals = { calories: 592.2, proteins: 72.92, fats: 20.12, carbs: 31.6 };
  await page.route("**/nutrition/daily?date=2026-09-10", (route) => route.fulfill({ json: {
    date: "2026-09-10", totals, meals: logged ? { snack: [{
      id: productId, user_id: owner, date: "2026-09-10", meal_type: "snack", product_id: productId,
      quantity_grams: 660, calculated_kbj: totals, product: {
        id: productId, name_ru: "Творог с малиной и йогуртом", source: "manual", ...totals,
      },
    }] } : {},
  } }));
  await page.goto("/help-center/nutrition?view=recipes&day=2026-09-10");
  const heading = page.locator("summary").filter({ hasText: "Творог с малиной и йогуртом" });
  const card = page.locator("details").filter({ has: heading });
  await heading.click();
  await card.getByRole("combobox", { name: "Порции" }).selectOption("2");
  await card.getByText("В дневник", { exact: true }).click();
  await card.getByRole("combobox", { name: "Приём пищи для записи" }).selectOption("snack");
  await card.getByRole("button", { name: "Записать блюдо" }).click();
  await expect(card.getByRole("alert")).toBeVisible();
  await card.getByRole("button", { name: "Записать блюдо" }).click();
  await expect(card.getByText("Блюдо добавлено")).toBeVisible();
  await card.getByRole("link", { name: "Перейти к записи" }).click();
  await expect(page).toHaveURL(/\/nutrition\?day=2026-09-10/);
  await expect(page.getByRole("listitem").filter({ hasText: "Творог с малиной и йогуртом · 660г" })).toBeVisible();
});

test("loads food thumbnails and finds recipes beyond the first page", async ({ page }) => {
  await page.goto("/help-center/nutrition?view=fiber");
  const search = page.getByRole("searchbox", { name: "Поиск продуктов" });
  await expect(page.getByRole("rowheader")).toHaveCount(26);
  await search.fill("чёрная фасоль");
  const beans = page.getByRole("rowheader", { name: /Чёрная фасоль/ });
  await expect(beans).toBeVisible();
  expect(await beans.locator("img").evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth))).toBe(96);
  await page.getByRole("button", { name: "Белок", exact: true }).click();
  await search.fill("курица");
  const chicken = page.getByRole("rowheader", { name: /Курица варёная/ });
  expect(await chicken.locator("img").evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth))).toBe(96);
  await page.getByRole("button", { name: "Рецепты", exact: true }).click();
  await expect(page.getByText(`Найдено: ${catalog.recipes.length}`, { exact: true })).toBeVisible();
  const grid = page.locator(".nutrition-recipe");
  await expect(grid).toHaveCount(12);
  await page.getByRole("button", { name: "Показать ещё рецепты" }).click();
  await expect(grid).toHaveCount(24);
  await page.getByRole("searchbox", { name: "Поиск рецептов" }).fill("фриттата с брокколи");
  await expect(grid).toHaveCount(1);
  const photo = grid.locator("img[src$='broccoli-feta-frittata.webp']");
  expect(await photo.evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth))).toBe(256);
});

test("opens both new calorie levels in daily and weekly menus", async ({ page }) => {
  await page.goto("/help-center/nutrition?view=menus");
  await page.getByRole("button", { name: /1\s?200 ккал/ }).click();
  await expect(page.getByRole("combobox", { name: "Завтрак", exact: true })).toHaveValue("blackberry-cottage");
  await page.getByRole("button", { name: /1\s?500 ккал/ }).click();
  await expect(page.getByRole("combobox", { name: "Завтрак", exact: true })).toHaveValue("pear-oats");
  await page.getByRole("button", { name: "План на неделю" }).click();
  await page.getByRole("button", { name: /1\s?200 ккал/ }).click();
  await expect(page.getByRole("group", { name: "Дни плана" }).getByRole("button")).toHaveCount(7);
  await page.getByRole("button", { name: /1\s?500 ккал/ }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: /1\s?500 ккал/ })).toHaveAttribute("aria-pressed", "true");
});
