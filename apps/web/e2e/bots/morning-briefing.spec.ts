import { expect, test } from "@playwright/test";
import {
  captureScreenshot,
  chooseOption,
  completeOnboarding,
  openBotPanel,
  signup,
} from "../helpers/helpers";

test("the Chief's panel turns the morning briefing on, keeps its time, and turns it off", async ({
  page,
}, testInfo) => {
  await signup(page, `briefing-${Date.now()}@rakazo.test`, "password12", "Briefing");
  await completeOnboarding(page);
  await openBotPanel(page);

  const row = page.getByTestId("morning-briefing");
  const briefingSwitch = row.getByRole("switch", { name: "Morning briefing" });
  const time = row.getByRole("combobox", { name: "Time of day" });
  await expect(briefingSwitch).not.toBeChecked();
  await expect(time).toHaveCount(0);

  await briefingSwitch.click();
  await expect(briefingSwitch).toBeChecked();
  await expect(briefingSwitch).toBeEnabled();
  await expect(time).toHaveText("7:30 AM");
  await captureScreenshot(page, testInfo, "morning-briefing");

  await chooseOption(time, "7:00 AM");
  await expect(time).toHaveText("7:00 AM");

  await page.reload();
  await openBotPanel(page);
  await expect(time).toHaveText("7:00 AM");
  // The row stands for the routine, so the list below does not repeat it.
  await expect(page.getByTestId("bot-settings").getByText("Morning briefing")).toHaveCount(1);

  await briefingSwitch.click();
  await expect(briefingSwitch).not.toBeChecked();
  await expect(time).toHaveCount(0);
});
