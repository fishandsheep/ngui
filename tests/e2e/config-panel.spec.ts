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

  const pill = page.locator(".request-simulator .simulator-pill");
  const outcome = page.locator(".right-panel .simulation-outcome");
  await expect(pill).toBeVisible();
  await expect(outcome).toBeVisible();

  await pill.click();

  const title = page.locator(".request-simulator .simulator-title");
  await expect(title).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("textbox", { name: /Host|主机/ })).toBeVisible();

  await title.click();

  await expect(pill).toBeVisible();
  await expect(page.getByRole("textbox", { name: /Host|主机/ })).toHaveCount(0);
});
