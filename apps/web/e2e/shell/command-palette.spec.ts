import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, signup } from "../helpers/helpers";

test("command palette runs actions", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `cmdk-actions-${stamp}@rakazo.test`, "password12", "CmdK Actions");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);

  const dialog = page.getByRole("dialog", { name: "Command menu" });
  await page.keyboard.press("ControlOrMeta+K");
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("command-palette")).toBeVisible();
  const search = page.getByTestId("command-palette-search");
  await expect(search).toBeFocused();
  await expect(page.getByTestId("command-palette-action-new-space")).toBeVisible();
  const lightTheme = page.getByTestId("command-palette-action-appearance-light");
  await lightTheme.scrollIntoViewIfNeeded();
  await expect(lightTheme).toBeVisible();
  await captureScreenshot(page, testInfo, "command-palette-actions");
  await lightTheme.click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  await page.keyboard.press("ControlOrMeta+K");
  await search.fill("models");
  await expect(page.getByRole("option", { name: "Settings: Models" })).toBeVisible();
  await page.getByRole("option", { name: "Settings: Models" }).click();
  await page.waitForURL(/[?&]settings=models/);
});
