import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { pinEnglishUi, skipTour } from "./helpers";

test.beforeEach(async ({ page }) => {
  await pinEnglishUi(page);
  await skipTour(page);
  await page.goto("/");
  await page.locator(".canvas-holder").waitFor({ state: "visible" });
});

/** Decodes a downloaded PNG and counts pixels matching a predicate. */
async function countPixels(
  page: import("@playwright/test").Page,
  filePath: string,
  isMatch: (r: number, g: number, b: number) => boolean
) {
  const imageBase64 = (await readFile(filePath)).toString("base64");
  return page.evaluate(
    async ({ base64, isMatchSource }) => {
      const isMatch = new Function(`return (${isMatchSource})`)() as (r: number, g: number, b: number) => boolean;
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
        if (isMatch(data[index], data[index + 1], data[index + 2])) matched += 1;
      }
      return { width: image.naturalWidth, height: image.naturalHeight, matched };
    },
    { base64: imageBase64, isMatchSource: isMatch.toString() }
  );
}

test("exports topology PNG with visible edge paths", async ({ page }) => {
  // Edge paths are stroke-only lines; a horizontal one has an empty bounding
  // box, so visibility is the wrong condition — attached is what we need.
  await page.waitForSelector("path.react-flow__edge-path", { state: "attached" });
  // Turn live tracing off so no edge is dimmed: the guards below then apply
  // to every edge in the export, independent of the fitted highlight set.
  await page.getByRole("button", { name: "Live tracing on" }).click();
  await expect(page.locator(".dimmed-edge")).toHaveCount(0);

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export topology as PNG" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("nginx-topology.png");
  const filePath = await download.path();
  expect(filePath).toBeTruthy();

  const result = await countPixels(
    page,
    filePath as string,
    (r, g, b) => Math.abs(r - g) > 24 || Math.abs(g - b) > 24 || Math.abs(r - b) > 24
  );
  expect(result.width).toBeGreaterThan(1000);
  expect(result.height).toBeGreaterThan(800);

  // Regression guard: html-to-image cannot inline CSS-styled SVG strokes by
  // itself, so png.ts freezes computed styles onto the paths. If that breaks,
  // edges vanish from the export. Paint every edge red and re-export; the
  // pixels must follow, whatever the theme's own edge palette is.
  await page.addStyleTag({ content: ".react-flow__edge-path { stroke: rgb(255, 0, 0) !important; }" });
  const redDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export topology as PNG" }).click();
  const redPath = await (await redDownload).path();

  const red = await countPixels(page, redPath as string, (r, g, b) => r > 200 && g < 120 && b < 120);
  expect(red.matched).toBeGreaterThan(200);
});
