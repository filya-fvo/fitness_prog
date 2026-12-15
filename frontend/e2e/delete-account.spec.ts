import { expect, test } from "@playwright/test";

import { acceptedLegalStatus } from "./legal-fixture";

const owner = "20000000-0000-4000-8000-000000000001";
const other = "20000000-0000-4000-8000-000000000002";

test("deletion requires explicit confirmation, keeps a failed session and clears only the deleted account", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.addInitScript(({ owner, other }) => {
    localStorage.setItem("fitness_jwt", "account-deletion-fixture");
    localStorage.setItem(`fitness_form_draft:v1:${owner}:profile`, "old");
    localStorage.setItem(`fitness_form_draft:v1:${other}:profile`, "keep");
  }, { owner, other });
  await page.route("**/users/me", (route) => route.fulfill({ json: {
    id: owner, telegram_id: null, username: "qa", auth_email: "qa@example.test",
    anthropometry: {}, goals: { onboarding_completed: true }, subscription_status: "free",
    onboarding_completed: true, legal_status: acceptedLegalStatus(owner),
  } }));
  const attempts: unknown[] = [];
  await page.route("**/users/me/delete", (route) => {
    attempts.push(route.request().postDataJSON());
    if (attempts.length === 1) return route.fulfill({ status: 503, json: { detail: "Offline fixture" } });
    return route.fulfill({ json: { removed_owner_ids: [owner] } });
  });

  await page.goto("/profile/settings?section=account");
  const open = page.getByRole("button", { name: "Удалить аккаунт", exact: true });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Удалить аккаунт FilFit?" });
  const submit = dialog.getByRole("button", { name: "Удалить навсегда" });
  await expect(submit).toBeDisabled();
  await dialog.getByRole("button", { name: "Отмена" }).click();
  await expect(dialog).toHaveCount(0);
  expect(attempts).toEqual([]);

  await open.click();
  await dialog.getByRole("textbox").fill("удалить");
  await submit.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("fitness_jwt"))).toBe("account-deletion-fixture");
  await submit.click();
  await expect(page.getByText("Аккаунт удалён", { exact: true })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(attempts).toEqual(Array(2).fill({ expected_owner: owner, confirmation: "УДАЛИТЬ" }));
  expect(await page.evaluate(({ owner, other }) => ({
    token: localStorage.getItem("fitness_jwt"),
    profile: localStorage.getItem("fitness_cached_user_v1"),
    deletedDraft: localStorage.getItem(`fitness_form_draft:v1:${owner}:profile`),
    otherDraft: localStorage.getItem(`fitness_form_draft:v1:${other}:profile`),
  }), { owner, other })).toEqual({ token: null, profile: null, deletedDraft: null, otherDraft: "keep" });
});
