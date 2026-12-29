import { expect, test } from "@playwright/test";
import { skipTour } from "./helpers";

for (const theme of ["dark", "light"]) {
  test(`keeps surrounding topology visible in ${theme} mode`, async ({ page }) => {
    await skipTour(page);
    await page.addInitScript((value) => localStorage.setItem("ngui-theme", value), theme);
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(page.locator(".nginx-node.dimmed").first()).toHaveCSS("opacity", "0.68");
    await expect(page.locator(".custom-flow-edge.dimmed-edge").first()).toHaveCSS("opacity", "0.46");
    await expect(page.locator(".nginx-node:not(.dimmed)").first()).toHaveCSS("opacity", "1");
  });
}
