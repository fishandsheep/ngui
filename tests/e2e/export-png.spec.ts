import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { pinEnglishUi, skipTour } from "./helpers";

test.beforeEach(async ({ page }) => {
  await pinEnglishUi(page);
  await skipTour(page);
  await page.goto("/");
  await page.locator(".canvas-holder").waitFor({ state: "visible" });
});

/** Decodes a downloaded PNG without eval/new Function (strict CSP safe) and counts matching pixels. */
async function countPixels(page: import("@playwright/test").Page, filePath: string, mode: "chromatic" | "red") {
  const imageBase64 = (await readFile(filePath)).toString("base64");
  return page.evaluate(
    async ({ base64, checkMode }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();

      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas 2D context is unavailable.");
      context.drawImage(image, 0, 0);

      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let matched = 0;
      for (let index = 0; index < data.length; index += 4) {
        if (data[index + 3] < 180) continue;
        const r = data[index];
        const g = data[index + 1];
        const b = data[index + 2];
        const ok =
          checkMode === "red"
            ? r > 200 && g < 120 && b < 120
            : Math.abs(r - g) > 24 || Math.abs(g - b) > 24 || Math.abs(r - b) > 24;
        if (ok) matched += 1;
      }
      return { width: image.naturalWidth, height: image.naturalHeight, matched };
    },
    { base64: imageBase64, checkMode: mode }
  );
}

test("exports topology PNG with visible edge paths", async ({ page }) => {
  await page.waitForSelector("path.react-flow__edge-path", { state: "attached" });
  await page.getByRole("button", { name: "Live tracing on" }).click();
  await expect(page.locator(".dimmed-edge")).toHaveCount(0);

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export topology as PNG" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("nginx-topology.png");
  const filePath = await download.path();
  expect(filePath).toBeTruthy();

  const result = await countPixels(page, filePath as string, "chromatic");
  expect(result.width).toBeGreaterThan(1000);
  expect(result.height).toBeGreaterThan(800);

  await page.addStyleTag({ content: ".react-flow__edge-path { stroke: rgb(255, 0, 0) !important; }" });
  const redDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export topology as PNG" }).click();
  const redPath = await (await redDownload).path();

  const red = await countPixels(page, redPath as string, "red");
  expect(red.matched).toBeGreaterThan(200);
});
