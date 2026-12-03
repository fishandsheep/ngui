import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { dismissFirstVisitTour } from "./helpers";

test("exports topology PNG with visible edge paths", async ({ page }) => {
  await page.goto("/");
  await dismissFirstVisitTour(page);
  await page.waitForSelector("path.react-flow__edge-path:not(.dimmed-edge)");
  const edgeColors = await page.locator("path.react-flow__edge-path:not(.dimmed-edge)").evaluateAll((paths) => [
    ...new Set(paths.map((path) => getComputedStyle(path).stroke))
  ]);
  const edgeRgb = edgeColors.flatMap((color) => {
    const channels = color.match(/\d+(?:\.\d+)?/g)?.map(Number);
    return channels && channels.length >= 3 ? [[channels[0], channels[1], channels[2]]] : [];
  });

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: /导出拓扑 PNG|Export topology as PNG/ }).click();
  const download = await downloadPromise;
  const filePath = await download.path();
  expect(filePath).toBeTruthy();

  const imageBase64 = (await readFile(filePath as string)).toString("base64");
  const result = await page.evaluate(async ({ base64, edgeRgb }) => {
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
    let edgeColorPixels = 0;
    for (let index = 0; index < data.length; index += 4) {
      const red = data[index];
      const green = data[index + 1];
      const blue = data[index + 2];
      const alpha = data[index + 3];
      if (alpha < 180) continue;

      const matchesEdgeColor = edgeRgb.some(([edgeRed, edgeGreen, edgeBlue]) => {
        const distance = Math.hypot(red - edgeRed, green - edgeGreen, blue - edgeBlue);
        return distance < 72;
      });
      if (matchesEdgeColor) edgeColorPixels += 1;
    }

    return {
      width: canvas.width,
      height: canvas.height,
      edgeColorPixels
    };
  }, { base64: imageBase64, edgeRgb });

  expect(result.width).toBeGreaterThan(1000);
  expect(result.height).toBeGreaterThan(800);
  // Default request mode dims unrelated paths; assert exported highlighted paths remain visible.
  expect(result.edgeColorPixels).toBeGreaterThan(20);
});
