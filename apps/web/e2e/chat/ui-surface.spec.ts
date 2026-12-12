import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, signup } from "../helpers/helpers";

test("a bot's interface is drawn in the chat and booking it sends the choices back", async ({
  page,
}, testInfo) => {
  await signup(page, `ui-surface-${Date.now()}@rakazo.test`, "password12", "Ui Surface");
  await completeOnboarding(page);

  // "ui demo" makes the scripted bot show a trip planner, so no model is involved.
  await page.getByPlaceholder(/^Message /).fill("show me a ui demo");
  await page.getByRole("button", { name: "Send message", exact: true }).click();

  const planner = page.getByTestId("ui-surface-card");
  await expect(planner).toContainText("Trip planner", { timeout: 30_000 });
  await expect(planner.getByRole("combobox", { name: "City" })).toContainText("Lisbon");
  await expect(planner).toContainText("€360");
  await planner.scrollIntoViewIfNeeded();
  await captureScreenshot(page, testInfo, "ui-surface-trip-planner");

  await planner.getByRole("combobox", { name: "City" }).click();
  await page.getByRole("option", { name: "Porto" }).click();
  await planner.getByRole("spinbutton", { name: "Nights" }).fill("5");
  await expect(planner).toContainText("€600");

  await planner.getByRole("button", { name: "Book" }).click();

  // The values go back as the person's reply, and the bot confirms on the planner itself.
  await expect(page.getByTestId("transcript")).toContainText("Nights: 5", { timeout: 30_000 });
  await expect(page.getByTestId("transcript")).toContainText("Booked. I added the confirmation");
  await expect(planner).toContainText("Booked 5 nights.");
  await expect(planner.getByRole("button", { name: "Book" })).toBeDisabled();
  await captureScreenshot(page, testInfo, "ui-surface-booked");
});
