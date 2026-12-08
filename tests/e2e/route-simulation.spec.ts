import { expect, test } from "@playwright/test";
import { pinEnglishUi, skipTour, waitForIssues } from "./helpers";

test.beforeEach(async ({ page }) => {
  await pinEnglishUi(page);
  await skipTour(page);
  await page.goto("/");
  await page.locator(".request-bar__input").waitFor({ state: "visible" });
});

test("traces the first configured route without being asked", async ({ page }) => {
  const input = page.locator(".request-bar__input");
  await expect(input).toHaveValue(/https:\/\/example\.com/);

  const result = page.getByRole("region", { name: "Route result" });
  await expect(result).not.toContainText("Enter a request above");
  await expect(page.locator(".route-trace")).toBeVisible();
});

test("traces a typed URL and keeps the host for bare paths", async ({ page }) => {
  const input = page.locator(".request-bar__input");

  await input.fill("https://shop.example.com/api/users?id=7");
  const result = page.getByRole("region", { name: "Route result" });
  await expect(result).not.toContainText("Enter a request above", { timeout: 10_000 });
  await expect(page.locator(".route-trace")).toContainText(/shop\.example\.com|\/api\/users/);

  await input.fill("/health");
  await expect(page.locator(".request-bar__preview")).toContainText("shop.example.com");
});

test("reports an invalid request inline", async ({ page }) => {
  await page.locator(".request-bar__input").fill("not a host!");
  await expect(page.locator(".request-hint.is-invalid")).toBeVisible();
  await expect(page.locator(".request-bar__input")).toHaveAttribute("aria-invalid", "true");
});

test("jumps from an issue to its source line", async ({ page }) => {
  const configuration = page.getByRole("textbox", { name: "Nginx configuration" });
  await configuration.fill(`http {
  server {
    listen 80;
    server_name demo.example;
    location / {
      proxy_pass http://missing_pool;
    }
  }
}`);

  await waitForIssues(page, /missing_pool/);

  const issue = page.locator("button.issue-item__main").first();
  await expect(issue).toContainText(/missing_pool|proxy_pass/);
  await issue.click();

  await expect(configuration).toBeFocused();
  await expect.poll(() => configuration.inputValue()).toContain("missing_pool");
  await expect(page.locator(".code-line-active")).toHaveCount(1);
});
