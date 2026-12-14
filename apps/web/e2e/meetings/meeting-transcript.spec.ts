import type { Locator } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, rpc, signup } from "../helpers/helpers";

const meetingUrl = "https://teams.microsoft.com/meet/123456789012?p=fake-passcode";
const launchDecision = "We agreed to send the launch draft on Friday.";

async function expectSameHeight(input: Locator, button: Locator) {
  const height = await input.evaluate((element) => element.getBoundingClientRect().height);
  expect(height).toBeGreaterThan(0);
  expect(await button.evaluate((element) => element.getBoundingClientRect().height)).toBe(height);
}

test("a meeting transcript stays on the paired desktop and can be read and deleted", async ({
  page,
}, testInfo) => {
  await signup(page, `meeting-${Date.now()}@rakazo.test`, "password12", "Meeting Tester");
  await completeOnboarding(page);
  await page.getByRole("button", { name: "Meetings", exact: true }).click();

  const meetings = page.getByRole("dialog", { name: "Meetings" });
  const linkInput = meetings.getByRole("textbox", { name: "Meeting link" });
  const joinButton = meetings.getByRole("button", { name: "Join meeting" });
  await expect(linkInput).toHaveAccessibleDescription(
    /Transcripts are saved only on your paired desktop/,
  );
  await linkInput.fill("invalid meeting link");
  await joinButton.click();
  await expect(
    meetings.getByText("Enter a valid Zoom, Google Meet, or Microsoft Teams link.", {
      exact: true,
    }),
  ).toBeVisible();
  await captureScreenshot(page, testInfo, "meeting-invalid-link");
  await linkInput.fill(meetingUrl);
  await expectSameHeight(linkInput, joinButton);
  await joinButton.click();
  await expect(meetings.getByText("In the meeting", { exact: true })).toBeVisible();
  await expect(meetings.getByText("Microsoft Teams", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "meeting-joined");

  await meetings.getByRole("button", { name: "Leave meeting" }).click();
  await meetings.getByRole("button", { name: "View transcript" }).click();
  const transcript = page.getByRole("dialog", { name: "Transcript" });
  await expect(transcript.getByText("Alex Rivera", { exact: true })).toBeVisible();
  await expect(transcript.getByText(launchDecision, { exact: true })).toBeVisible();
  await expect(transcript.getByText("Sam Chen", { exact: true })).toBeVisible();
  await expect(transcript.getByText("I will check the final copy.", { exact: true })).toBeVisible();
  await expect(transcript.getByRole("button", { name: "Share transcript with Space" })).toHaveCount(
    0,
  );
  await captureScreenshot(page, testInfo, "meeting-transcript");

  const artifacts = await rpc<{ items: unknown[] }>(page, "artifacts/listSpace", {});
  expect(artifacts.items).toHaveLength(0);

  await transcript.getByRole("button", { name: "Delete transcript" }).click();
  const confirmation = page.getByRole("alertdialog", { name: "Delete this transcript?" });
  await expect(confirmation).toHaveAccessibleDescription(/deleted from your paired desktop/);
  await confirmation.getByRole("button", { name: "Delete transcript" }).click();
  await expect(meetings).toBeVisible();
  await expect(meetings.getByRole("button", { name: "View transcript" })).toHaveCount(0);
});
