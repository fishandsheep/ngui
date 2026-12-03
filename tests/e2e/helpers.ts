import { expect, type Page } from "@playwright/test";

/**
 * The guided tour auto-starts on a first visit, and the overlay blocks page
 * interaction until it is dismissed. Fresh test contexts never have the
 * "tour done" preference, so dismiss it before interacting with the app.
 */
export async function dismissFirstVisitTour(page: Page) {
  const popover = page.locator(".driver-popover");
  try {
    await popover.waitFor({ state: "visible", timeout: 2500 });
  } catch {
    return;
  }
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);
}
