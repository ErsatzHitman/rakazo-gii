import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { deferred } from "@rakazo/core/test-async";
import { captureScreenshot, completeOnboarding, rpc, signup } from "../helpers/helpers";

async function openBotInSpace(page: Page, spaceId: string, botId: string, name: string) {
  await page.evaluate((id) => localStorage.setItem("rakazo:space-id", id), spaceId);
  await page.goto(`/app/${botId}`);
  await expect(page.getByPlaceholder(`Message ${name}`)).toBeVisible();
}

async function send(page: Page, text: string) {
  const composer = page.getByRole("combobox", { name: /Message/ });
  await composer.fill(text);
  await composer.press("Enter");
  await expect(page.getByTestId("message-user-bubble").filter({ hasText: text })).toBeVisible();
}

test("an owner invites someone by link and both see the space's members", async ({
  browser,
}, testInfo) => {
  const owner = await browser.newContext();
  const invitee = await browser.newContext();
  const ownerPage = await owner.newPage();
  const inviteePage = await invitee.newPage();
  await owner.grantPermissions(["clipboard-read", "clipboard-write"]);
  const stamp = Date.now();

  await signup(ownerPage, `share-owner-${stamp}@rakazo.test`, "password12", "Ada Owner");
  await completeOnboarding(ownerPage);
  const home = await rpc<{ id: string }>(ownerPage, "spaces/create", { name: "Home" });
  await ownerPage.reload();

  const ownerSidebar = ownerPage.locator("aside").first();
  await ownerSidebar.getByRole("button", { name: "Settings for Home" }).press("Enter");
  const ownerSettings = ownerPage.getByTestId("user-settings");
  await expect(ownerSettings).toHaveAttribute("data-settings-section", "space");
  await expect(ownerSettings.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
  await expect(ownerSettings.getByText("Owner", { exact: true })).toBeVisible();
  await expect(ownerSettings.getByRole("button", { name: "Leave space" })).toHaveCount(0);

  await ownerSettings.getByRole("button", { name: "Invite" }).click();
  await ownerPage.getByRole("menuitem", { name: "Copy invite link" }).click();
  await expect(ownerPage.getByText("Invite link copied")).toBeVisible();
  const readClipboard = () => ownerPage.evaluate(() => navigator.clipboard.readText());
  const cancelledInviteUrl = await readClipboard();
  await captureScreenshot(ownerPage, testInfo, "space-members-owner");

  const finishCancel = deferred();
  const cancelInvites = "**/rpc/spaces/invites/cancel";
  await ownerPage.route(
    cancelInvites,
    async (route) => {
      await finishCancel.promise;
      await route.continue();
    },
    { times: 1 },
  );
  const copyInvite = ownerPage.getByRole("menuitem", { name: "Copy invite link" });
  try {
    await ownerSettings.getByRole("button", { name: "More", exact: true }).click();
    await ownerPage.getByRole("menuitem", { name: "Cancel open invites" }).click();
    await ownerSettings.getByRole("button", { name: "Invite" }).click();
    await expect(copyInvite).toBeDisabled();
    await captureScreenshot(ownerPage, testInfo, "space-invite-cancellation-pending");
  } finally {
    finishCancel.resolve();
  }
  await copyInvite.click();
  await expect.poll(readClipboard).not.toBe(cancelledInviteUrl);
  const inviteUrl = await readClipboard();
  expect(inviteUrl).toMatch(/\/invite\//);

  // A signed-out invitee signs in first and comes back to the invite.
  const invitePath = new URL(inviteUrl).pathname;
  await inviteePage.goto(invitePath);
  await expect(inviteePage).toHaveURL(/\/sign-in\?next=%2Finvite%2F/);

  await signup(inviteePage, `share-invitee-${stamp}@rakazo.test`, "password12", "Bob Invitee");
  await completeOnboarding(inviteePage);
  await inviteePage.goto(invitePath);
  await expect(inviteePage.getByRole("heading", { name: "Join Home" })).toBeVisible();
  await expect(inviteePage.getByText("Ada Owner invited you")).toBeVisible();
  await captureScreenshot(inviteePage, testInfo, "space-invite");
  await inviteePage.getByRole("button", { name: "Join", exact: true }).click();
  await inviteePage.waitForURL(/\/app/);

  const inviteeSidebar = inviteePage.locator("aside").first();
  await expect(inviteeSidebar.getByText("Home", { exact: true })).toBeVisible();
  await inviteeSidebar.getByRole("button", { name: "Settings for Home" }).press("Enter");
  const inviteeSettings = inviteePage.getByTestId("user-settings");
  await expect(inviteeSettings.getByText("Ada Owner")).toBeVisible();
  await expect(inviteeSettings.getByText("Bob Invitee")).toBeVisible();
  // Bob is from outside Ada's organization, so he joined this Space alone, as a guest.
  await expect(
    inviteeSettings.getByRole("listitem").filter({ hasText: "Bob Invitee" }),
  ).toContainText("External");
  await expect(inviteeSettings.getByRole("button", { name: "Invite" })).toHaveCount(0);
  await expect(inviteeSettings.getByRole("button", { name: "Leave space" })).toBeVisible();
  await captureScreenshot(inviteePage, testInfo, "space-members-member");

  // Both people talk to the space's one assistant; each sees who wrote what.
  const chief = await ownerPage.request
    .post("/rpc/bots/list", { headers: { "x-rakazo-space-id": home.id }, data: { json: {} } })
    .then(
      async (response) => ((await response.json()) as { json: Array<{ id: string }> }).json[0]!,
    );
  await openBotInSpace(ownerPage, home.id, chief.id, "Chief of Staff");
  await send(ownerPage, "Can you plan dinner for Saturday?");
  await openBotInSpace(inviteePage, home.id, chief.id, "Chief of Staff");
  await send(inviteePage, "Make it vegetarian please");
  await expect(inviteePage.getByText("Ada Owner", { exact: true })).toBeVisible();
  await captureScreenshot(inviteePage, testInfo, "shared-thread-invitee");
  await ownerPage.reload();
  await expect(ownerPage.getByText("Bob Invitee", { exact: true })).toBeVisible();
  // The Space with someone from outside is marked in the sidebar, for screen readers too.
  const homeSection = ownerPage
    .locator("aside")
    .first()
    .locator(`[data-sidebar-space="${home.id}"]`);
  await expect(homeSection.locator('svg[data-gii-icon="Globe"]')).toBeVisible();
  await expect(homeSection.getByText("Shared with guests", { exact: true })).toHaveCount(1);
  await captureScreenshot(ownerPage, testInfo, "shared-thread-owner");

  // The link was single use. Leave the chat first: its open streams react to the session
  // change and navigate the page, which aborts the next sign-up navigation.
  await inviteePage.goto("about:blank");
  await invitee.clearCookies();
  await signup(inviteePage, `share-late-${stamp}@rakazo.test`, "password12", "Late Invitee");
  await completeOnboarding(inviteePage);
  await inviteePage.goto(invitePath);
  await expect(
    inviteePage.getByRole("heading", { name: "This invite link is no longer valid." }),
  ).toBeVisible();
  await captureScreenshot(inviteePage, testInfo, "space-invite-invalid");

  await owner.close();
  await invitee.close();
});
