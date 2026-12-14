import { expect, test } from "@playwright/test";

import { acceptedLegalStatus } from "./legal-fixture";

const userId = "11111111-1111-4111-8111-111111111111";
const programs = [
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Домашняя силовая",
    description: "Тренировка дома с гантелями",
    level: "intermediate",
    structure: { sex: ["female"], location: "home", equipment: ["dumbbells"] },
  },
  {
    id: "33333333-3333-4333-8333-333333333333",
    name: "Уличная база",
    description: "Знакомство с тренировками на улице",
    level: "beginner",
    structure: { sex: ["male"], location: "outdoor", equipment: ["bodyweight"] },
  },
].map((program) => ({
  ...program,
  duration_weeks: 4,
  workout_type: "strength",
  is_template: true,
  publication_status: "published",
  is_current: true,
}));

const homeCover = "/app-media/program-covers/female-home-intermediate.webp";
const outdoorCover = "/app-media/program-covers/male-outdoor-beginner.webp";

test("shows the program cover across home, catalog details and profile", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.addInitScript(() => localStorage.setItem("fitness_jwt", "program-covers-e2e"));
  await page.route("**/users/me", (route) => route.fulfill({ json: {
    id: userId, telegram_id: null, username: "qa", auth_email: "qa@example.test",
    anthropometry: { sex: "female" },
    goals: { onboarding_completed: true, active_program_id: programs[0].id, location: "home", level: "intermediate", equipment: ["dumbbells"] },
    subscription_status: "free", stars_balance: 0, onboarding_completed: true,
    legal_status: acceptedLegalStatus(userId),
  } }));
  await page.route(/\/programs(?:\?|$)/, (route) => route.request().resourceType() === "document"
    ? route.continue()
    : route.fulfill({ json: { items: programs, total: programs.length } }));
  await page.route(/\/programs\/mine(?:\?|$)/, (route) => route.fulfill({ json: { items: [], total: 0 } }));
  await page.route(/\/exercises(?:\?|$)/, (route) => route.fulfill({ json: { items: [], total: 0, page: 1, page_size: 200 } }));

  await page.goto("/");
  const homeBanner = page.locator(".home-program-banner");
  await expect(homeBanner).toHaveCSS("background-image", new RegExp(homeCover));
  await homeBanner.screenshot({ path: testInfo.outputPath("home-banner.png") });

  await page.goto("/programs");
  await page.getByRole("button", { name: "Все программы", exact: true }).click();
  await page.getByRole("button", { name: "Сбросить фильтры" }).click();
  const homeCard = page.locator(".program-card-photo").filter({ hasText: programs[0].name }).first();
  const streetCard = page.locator(".program-card-photo").filter({ hasText: programs[1].name }).first();
  await expect(homeCard).toHaveCSS("background-image", new RegExp(homeCover));
  await expect(streetCard).toHaveCSS("background-image", new RegExp(outdoorCover));
  await streetCard.evaluate((card) => card.scrollIntoView({ block: "center" }));
  await streetCard.screenshot({ path: testInfo.outputPath("catalog-card.png") });
  await homeCard.getByRole("button", { name: "Детали" }).click();
  const details = homeCard.locator(".program-detail-hero");
  await expect(details).toHaveCSS("background-image", new RegExp(homeCover));
  await details.screenshot({ path: testInfo.outputPath("catalog-detail.png") });

  await page.goto("/profile/settings?section=program");
  await expect(page.getByRole("button", { name: "Женщинам", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Для всех", exact: true }).click();
  const profileCard = page.locator("article").filter({ hasText: programs[1].name });
  const thumbnail = profileCard.locator("img");
  await expect(thumbnail).toHaveAttribute("src", outdoorCover);
  await profileCard.evaluate((card) => card.scrollIntoView({ block: "center" }));
  await expect.poll(() => thumbnail.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await profileCard.screenshot({ path: testInfo.outputPath("profile-thumbnail.png") });
});
