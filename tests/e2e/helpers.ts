import { expect, type Page } from "@playwright/test";

/**
 * The interface language follows the browser locale, which varies between
 * developer machines and CI images. Pin it to English so assertions match one
 * catalog; the tour preference stays untouched for specs that need it.
 */
export async function pinEnglishUi(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem("ngui-language", "en");
  });
}

/** Seed the "tour done" preference so the overlay never appears. */
export async function skipTour(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem("ngui-tour-done", "1");
  });
}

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

/** Wait until the workspace has analyzed a configuration and issues settled. */
export async function waitForIssues(page: Page, pattern: RegExp | string) {
  const issues = page.locator(".issues");
  await expect
    .poll(
      async () => {
        const text = (await issues.textContent()) ?? "";
        return typeof pattern === "string" ? text.includes(pattern) : pattern.test(text);
      },
      { timeout: 10_000 }
    )
    .toBe(true);
}
