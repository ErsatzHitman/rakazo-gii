import { expect, test } from "@playwright/test";
import { captureScreenshot } from "../helpers/helpers";

const fixture = "/e2e/fixtures/markdown-diagram.html?case=chart";

test("a chart fence is drawn as an interactive chart that fits a phone and shows exact values on hover", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(fixture);
  const message = page.getByTestId("diagram-fixture");
  const charts = message.getByTestId("chat-chart");
  await expect(charts).toHaveCount(2);
  await expect(message.locator("pre")).toHaveCount(0);

  const line = charts.first();
  const svg = line.locator("svg");
  const frame = await message.boundingBox();
  const drawn = await svg.boundingBox();
  expect(drawn!.width).toBeLessThanOrEqual(frame!.width);

  // The gap in the first series breaks its line into two strokes.
  const firstSeries = await svg.locator("path[stroke]").first().getAttribute("d");
  expect(firstSeries?.match(/M/g)).toHaveLength(2);

  await svg.hover({ position: { x: drawn!.width / 2, y: 80 } });
  const tip = line.locator(".rk-chat-chart-tip");
  await expect(tip).toBeVisible();
  await expect(tip).toContainText("$");
  await expect(tip).toContainText("2024");

  await captureScreenshot(page, testInfo, "markdown-chart-phone");
});
