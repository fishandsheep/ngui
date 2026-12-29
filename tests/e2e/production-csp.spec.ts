import { expect, test } from "@playwright/test";
import { pinEnglishUi, skipTour } from "./helpers";

test.beforeEach(async ({ page }) => {
  await pinEnglishUi(page);
  await skipTour(page);
  await page.goto("/");
  await page.locator(".request-bar__input").waitFor({ state: "visible" });
});

test("ships a strict no-network CSP and refuses outbound fetch", async ({ page }) => {
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("connect-src 'none'");
  expect(csp).toContain("worker-src 'self'");

  const blocked = await page.evaluate(async () => {
    try {
      await fetch("https://example.com/");
      return false;
    } catch {
      return true;
    }
  });
  expect(blocked).toBe(true);
});

test("supports method, headers/assumptions drawer, shortcuts modal, and redacted exports under CSP", async ({
  page
}) => {
  // Method + headers + filesystem drawer
  await page.getByRole("combobox", { name: "HTTP method" }).selectOption("POST");
  await page.getByRole("button", { name: "Headers & assumptions" }).click();
  await page.getByRole("button", { name: "+ WebSocket" }).click();
  await expect(page.locator(".request-headers-list")).toContainText("Upgrade: websocket");
  await page.getByRole("radio", { name: "File missing" }).click();
  await expect(page.getByRole("radio", { name: "File missing" })).toHaveAttribute("aria-checked", "true");

  // Shortcuts dialog via `?`
  await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
  const shortcuts = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(shortcuts).toBeVisible();
  await shortcuts.getByRole("button", { name: "Close" }).click();
  await expect(shortcuts).not.toBeVisible();

  // Export Markdown report with redaction enabled
  await page.getByRole("button", { name: "Export topology as JSON" }).click();
  const exportDialog = page.getByRole("dialog", { name: "Export" });
  await expect(exportDialog).toBeVisible();
  await exportDialog.getByRole("radio", { name: "Markdown report" }).click();
  await exportDialog.getByRole("checkbox", { name: /Redact/ }).check();

  const downloadPromise = page.waitForEvent("download");
  await exportDialog.getByRole("button", { name: "Download" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("nginx-report.md");

  // Visible toast confirms export
  await expect(page.locator(".toast")).toContainText("nginx-report.md");
});

test("shows effective response headers and supports localized issue search under CSP", async ({ page }) => {
  const editor = page.getByRole("textbox", { name: "Nginx configuration" });
  await editor.fill(`http {
  server {
    listen 443 ssl http2;
    server_name app.example.com;
    ssl_certificate /etc/ssl/c.crt;
    ssl_certificate_key /etc/ssl/c.key;
    add_header Strict-Transport-Security "max-age=31536000" always;
    location /denied {
      add_header Cache-Control "no-store";
      valid_referers none blocked example.com;
      autoindex on;
      return 403;
    }
  }
}`);

  const result = page.getByRole("region", { name: "Route result" });
  await expect(result).toContainText("Response headers (add_header)");
  await expect(result).toContainText("Cache-Control: no-store");
  await expect(result).toContainText("omitted on 403");
  await expect(result).toContainText("Dropped inherited headers: Strict-Transport-Security");

  const original = await editor.inputValue();
  await editor.fill(original.replace("location /denied {", "location /denied { add_header_inherit merge;"));
  await expect(result).toContainText("Strict-Transport-Security: max-age=31536000");
  await expect(result).not.toContainText("Dropped inherited headers");

  // Switch to Chinese UI and search issues by Chinese translated text.
  await page.getByRole("button", { name: "切换到中文" }).click();
  await page.getByRole("button", { name: "配置中的全部问题" }).click();
  const issueSearch = page.getByRole("searchbox", { name: "筛选问题…" });
  await expect(issueSearch).toBeVisible();
  await issueSearch.fill("目录");
  await expect(page.locator(".issues")).toContainText("autoindex on");
});
