import { expect, test } from "@playwright/test";

test("legacy coach bookmarks open Help without requesting chat history", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (/\/ai\/(?:history|chat|analyze)(?:\?|$)/.test(request.url())) requests.push(request.url());
  });

  await page.goto("/ai");

  await expect(page).toHaveURL(/\/help-center$/);
  await expect(page.getByRole("heading", { name: "Помощь", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /Поддержка/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Открыть FAQ/ })).toBeVisible();
  expect(requests).toEqual([]);
});
