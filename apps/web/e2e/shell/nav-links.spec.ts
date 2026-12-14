import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, signup } from "../helpers/helpers";

test.beforeEach(async ({ page }) => {
  await page.route("**/ext/clients/", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><title>Clients</title><h1>Client list</h1><a href="#details">Details</a>',
    }),
  );
  await signup(page, `nav-links-${crypto.randomUUID()}@rakazo.test`, "password12", "Links QA");
  await completeOnboarding(page);
});

test("an operator menu link opens its page sandboxed inside the app", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId("user-menu-trigger").click();
  const frameRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/ext/clients/") frameRequests.push(request.url());
  });
  await page.route("**/rpc/me", (route) => route.abort());
  await page.getByRole("button", { name: "Clients", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/x\/clients$/);
  const retry = page.getByRole("alert").getByRole("button", { name: "Try again" });
  await expect(retry).toBeEnabled();
  expect(frameRequests).toHaveLength(0);
  await page.unroute("**/rpc/me");
  await retry.click();
  await expect(page.getByRole("heading", { name: "Clients", exact: true })).toBeVisible();
  const frame = page.locator("iframe[title='Clients']");
  await expect(frame).toHaveAttribute(
    "sandbox",
    "allow-scripts allow-forms allow-popups allow-downloads",
  );
  await expect(page.frameLocator("iframe[title='Clients']").getByRole("heading")).toHaveText(
    "Client list",
  );
  await captureScreenshot(page, testInfo, "nav-link-page");

  // Header Back skips navigation inside the frame. Forward still reopens the link.
  await frame.contentFrame().getByRole("link", { name: "Details" }).click();
  await page.getByRole("link", { name: "Back" }).click();
  await expect(frame).toBeHidden();
  await expect(page.getByTestId("chat-header")).toBeVisible();
  await page.goForward();
  await expect(frame).toBeVisible();
  await page.goto("/app/x/unknown");
  await expect(page).not.toHaveURL(/\/app\/x\//);
});

test("a direct operator link survives a failed lookup and leaves no Back loop", async ({
  page,
}, testInfo) => {
  await page.goto("/app/artifacts");
  await page.route("**/rpc/me", (route) => route.abort());
  await page.goto("/app/x/clients");
  const retry = page.getByRole("alert").getByRole("button", { name: "Try again" });
  await expect(retry).toBeEnabled();
  await expect(page).toHaveURL("/app/x/clients");
  await expect(page.locator("iframe[title='Clients']")).toHaveCount(0);
  await captureScreenshot(page, testInfo, "nav-link-retry");

  await page.unroute("**/rpc/me");
  await retry.click();
  await expect(page.frameLocator("iframe[title='Clients']").getByRole("heading")).toHaveText(
    "Client list",
  );
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page.getByTestId("chat-header")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL("/app/artifacts");
});
