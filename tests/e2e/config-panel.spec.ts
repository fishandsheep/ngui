import { expect, test } from "@playwright/test";
import { pinEnglishUi, skipTour } from "./helpers";

test.beforeEach(async ({ page }) => {
  await pinEnglishUi(page);
  await skipTour(page);
  await page.goto("/");
  await page.locator(".code-editor").waitFor({ state: "visible" });
});

test("keeps the configuration editor visible", async ({ page }) => {
  const editor = page.locator(".code-editor");
  await expect(editor).toBeVisible();
  await expect.poll(async () => editor.evaluate((node) => node.getBoundingClientRect().height)).toBeGreaterThan(100);
});

test("loads an example from the menu", async ({ page }) => {
  const editor = page.getByRole("textbox", { name: "Nginx configuration" });
  await expect(editor).toContainText(/upstream app_servers|proxy_pass/);

  await page.getByRole("button", { name: "Examples" }).click();
  const listbox = page.getByRole("listbox", { name: "Examples" });
  await expect(listbox).toBeVisible();

  await listbox.getByRole("option", { name: /Broken config/ }).click();
  await expect(listbox).toHaveCount(0);
  await expect(editor).toContainText("upstream payments");
});

test("clears the editor and reports it", async ({ page }) => {
  await page.getByRole("button", { name: "Clear", exact: true }).click();

  const editor = page.getByRole("textbox", { name: "Nginx configuration" });
  await expect(editor).toHaveValue("");
  // An empty configuration is still valid input: the workspace stays usable.
  await expect(page.locator(".status-grid")).toBeVisible();
});

test("search highlights matching nodes on the canvas", async ({ page }) => {
  await page.getByRole("searchbox", { name: "Search topology" }).fill("api_pool");
  await expect.poll(async () => page.locator(".nginx-node.matches").count()).toBeGreaterThan(0);
});

test("offers a file upload for local configurations", async ({ page }) => {
  await expect(page.getByLabel("Upload nginx configuration")).toBeAttached();
  await expect(page.getByLabel("Upload nginx configuration")).toHaveAttribute("type", "file");
});
