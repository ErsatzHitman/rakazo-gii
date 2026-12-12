import { expect, test } from "@playwright/test";
import { captureScreenshot } from "../helpers/helpers";

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`reconnect loading follows the motion preference: ${reducedMotion}`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ reducedMotion });
    await page.route("**/api/auth/get-session**", (route) =>
      route.fulfill({ status: 503, json: { message: "Simulated outage" } }),
    );
    await page.goto("/app");

    const label = page.getByText("Reconnecting", { exact: true });
    await expect(label).toBeVisible();
    const indicator = label.locator("..").locator('svg[aria-hidden="true"]');
    await expect(indicator).toBeVisible();
    await expect(indicator).toHaveCSS(
      "animation-name",
      reducedMotion === "reduce" ? "none" : "spin",
    );
    await expect(label).toHaveCSS("animation-name", "none");
    await expect(label).toHaveCSS("background-image", "none");
    await expect(label).not.toHaveCSS("color", "rgba(0, 0, 0, 0)");
    await expect(page.getByText("Can't reach the server.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry now" })).toBeEnabled();
    await captureScreenshot(page, testInfo, `reconnect-loading-${reducedMotion}`);
  });
}
