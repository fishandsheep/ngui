import { expect, test } from "@playwright/test";
import { dismissFirstVisitTour } from "./helpers";

test("auto-starts the tour on first visit and never repeats it", async ({ page }) => {
  await page.goto("/");

  const popover = page.locator(".driver-popover");
  await expect(popover).toBeVisible();
  await expect(popover).toContainText(/Welcome to Nginx UI|欢迎使用 Nginx UI/);

  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);

  await page.reload();
  await page.locator(".code-editor").waitFor({ state: "visible" });
  await expect(popover).toHaveCount(0);
});

test("replays the tour from the toolbar button", async ({ page }) => {
  await page.goto("/");
  await dismissFirstVisitTour(page);

  await page.getByRole("button", { name: /Start the guided tour|开始功能导览/ }).click();
  const popover = page.locator(".driver-popover");
  await expect(popover).toBeVisible();
  await expect(popover).toContainText(/Welcome to Nginx UI|欢迎使用 Nginx UI/);

  await popover.getByRole("button", { name: /Next|下一步/ }).click();
  await expect(popover).toContainText(/Configuration editor|配置编辑器/);
  await expect(page.locator(".left-panel.driver-active-element")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);
});
