import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { ThreadSnapshot } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import {
  activeBotId,
  captureScreenshot,
  completeOnboarding,
  openUserSettings,
  rpc,
  signup,
} from "../helpers/helpers";
import {
  fakePeerChannels,
  fakePeerClosed,
  fakePeerMicEnabled,
  installFakePeerConnection,
} from "./fake-peer-connection";

// The browser's fake microphone stands in for a person; the scripted live provider answers, and the
// peer connection is replaced because a real handshake cannot complete against it.
test.use({
  permissions: ["microphone"],
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  },
});

type Preset = "demo" | "secret" | "work" | "fail-open";

/** A member whose scripted voice connection plays `preset`, opted in, on the bot's chat. */
async function openChat(page: Page, preset: Preset, options: { optIn?: boolean } = {}) {
  await installFakePeerConnection(page);
  await signup(
    page,
    `live-voice-${preset}-${Date.now()}@rakazo.test`,
    "password12",
    "Live Voice Caller",
  );
  await completeOnboarding(page);
  await rpc(page, "voice/connect", { provider: "scripted", apiKey: `scripted-live:${preset}` });
  if (options.optIn ?? true) await rpc(page, "voice/live/setOptIn", { enabled: true });
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);
  const callButton = page.getByTestId("call-button");
  // Until the voice status loads, the call button opens voice settings instead of calling.
  await expect(callButton).toHaveAttribute("data-voice-ready", "");
  return callButton;
}

/** The orb of the open call; its state names what the call is doing. */
const orbOf = (call: Locator) => call.locator("svg[data-state]");

test("a live call connects, speaks, listens and mutes", async ({ page }, testInfo) => {
  const callButton = await openChat(page, "demo");
  // The start request is held, so the call stays on its connecting screen.
  const release = deferred();
  await page.route("**/rpc/voice/live/start", async (route) => {
    await release.promise;
    await route.continue();
  });

  await callButton.click();
  const call = page.getByTestId("call-view");
  await expect(call).toBeVisible();
  await expect(orbOf(call)).toHaveAttribute("data-state", "connecting");
  await captureScreenshot(page, testInfo, "live-call-connecting");

  release.resolve();
  await expect(orbOf(call)).toHaveAttribute("data-state", "speaking");
  await expect(call.getByText("Speaking", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "live-call-speaking");
  // The unused data channel gives the offer its application section and carries nothing.
  expect(await fakePeerChannels(page)).toEqual(["events"]);

  await expect(orbOf(call)).toHaveAttribute("data-state", "listening");
  await expect(call.getByText("Listening", { exact: true })).toBeVisible();
  await expect.poll(() => fakePeerMicEnabled(page)).toBe(true);
  await captureScreenshot(page, testInfo, "live-call-listening");

  await call.getByRole("button", { name: "Mute" }).click();
  await expect(orbOf(call)).toHaveAttribute("data-state", "muted");
  await expect.poll(() => fakePeerMicEnabled(page)).toBe(false);
  await captureScreenshot(page, testInfo, "live-call-muted");

  await call.getByRole("button", { name: "Hang up" }).click();
  await expect(call).toBeHidden();
  await expect.poll(() => fakePeerClosed(page)).toBe(true);
});

test("a code asked for on screen closes the microphone and tells the caller to hang up", async ({
  page,
}, testInfo) => {
  const callButton = await openChat(page, "secret");
  await callButton.click();
  const call = page.getByTestId("call-view");
  await expect(call).toBeVisible();

  await expect(orbOf(call)).toHaveAttribute("data-state", "awaiting");
  await expect(call.getByText("Hang up, then enter the code on screen.")).toBeVisible();
  await expect.poll(() => fakePeerMicEnabled(page)).toBe(false);
  await captureScreenshot(page, testInfo, "live-call-awaiting-secret");
});

test("work started by voice runs in the chat and the hang-up keeps the transcript", async ({
  page,
}, testInfo) => {
  const callButton = await openChat(page, "work");
  await callButton.click();
  const call = page.getByTestId("call-view");
  await expect(call).toBeVisible();

  // The helper may finish before a screenshot could catch it, so the orb is captured only if it shows.
  const working = call.locator('svg[data-state="working"]');
  if (
    await working.waitFor({ state: "attached", timeout: 15_000 }).then(
      () => true,
      () => false,
    )
  ) {
    await captureScreenshot(page, testInfo, "live-call-working");
  }

  const botId = activeBotId(page);
  await expect
    .poll(async () => {
      const thread = await rpc<ThreadSnapshot>(page, "threads/get", { botId });
      return thread.messages.some((message) => message.role === "user" && message.callId);
    })
    .toBe(true);

  await call.getByRole("button", { name: "Hang up" }).click();
  await expect(call).toBeHidden();
  // The helper's card sits between the caller's request and the hang-up, so the call shows as two
  // cards: the request in the first and the hang-up with the spoken turns in the last.
  const cards = page.getByTestId("voice-chat-card");
  await expect(cards).toHaveCount(2);
  const card = cards.last();
  await card.getByRole("button").first().click();
  await expect(card.getByText("What would you like to work on?")).toBeVisible();
  await captureScreenshot(page, testInfo, "live-call-transcript-card");
});

test("a refused live start keeps the ordinary turn-based call", async ({ page }) => {
  const callButton = await openChat(page, "fail-open");
  await callButton.click();
  const call = page.getByTestId("call-view");
  await expect(call).toBeVisible();

  // The same call goes on without the orb once the live start has been refused.
  await expect(call.getByText("Listening", { exact: true })).toBeVisible();
  await expect(orbOf(call)).toHaveCount(0);
  await call.getByRole("button", { name: "Hang up" }).click();
  await expect(call).toBeHidden();
});

test("live voice calls are switched on in settings for the member's own key", async ({
  page,
}, testInfo) => {
  await openChat(page, "demo", { optIn: false });
  const settings = await openUserSettings(page, "voice");
  const live = settings.getByRole("switch", { name: "Live voice calls" });
  await expect(live).not.toBeChecked();
  await live.click();
  await expect(live).toBeChecked();
  await live.scrollIntoViewIfNeeded();
  await captureScreenshot(page, testInfo, "live-voice-settings");
});
