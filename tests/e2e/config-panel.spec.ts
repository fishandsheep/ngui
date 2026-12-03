import { expect, test } from "@playwright/test";
import { dismissFirstVisitTour } from "./helpers";

test("keeps the configuration editor visible", async ({ page }) => {
  await page.goto("/");
  await dismissFirstVisitTour(page);

  const editor = page.locator(".code-editor");
  await expect(editor).toBeVisible();
  await expect.poll(async () => editor.evaluate((node) => node.getBoundingClientRect().height)).toBeGreaterThan(100);
});

test("allows the request route simulator to expand and collapse", async ({ page }) => {
  await page.goto("/");
  await dismissFirstVisitTour(page);

  const title = page.locator(".request-simulator .simulator-title");
  const outcome = page.locator(".simulation-outcome");
  await expect(title).toHaveAttribute("aria-expanded", "false");
  await expect(outcome).toHaveCount(0);

  await title.click();

  await expect(title).toHaveAttribute("aria-expanded", "true");
  await expect(outcome).toBeVisible();

  await title.click();

  await expect(title).toHaveAttribute("aria-expanded", "false");
  await expect(outcome).toHaveCount(0);
});
