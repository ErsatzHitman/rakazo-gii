import { expect, test } from "@playwright/test";
import {
  activeBotId,
  captureScreenshot,
  completeOnboarding,
  rpc,
  signup,
  themeColor,
} from "../helpers/helpers";

test("the bubble and composer keep their theme colors independently of the avatar", async ({
  page,
}, testInfo) => {
  await signup(page, `bubble-colors-${Date.now()}@rakazo.test`, "password12", "Bubble Demo");
  await completeOnboarding(page);
  await rpc(page, "bots/update", { botId: activeBotId(page), color: "#FF781C" });
  await page.reload();

  const message = "Let's plan the week ahead.";
  await page.route("**/rpc/links/favicon", (route) =>
    route.fulfill({ json: { json: { icon: null } } }),
  );
  const composer = page.getByRole("combobox", { name: /^Message/ });
  await composer.fill(`${message} https://docs.example.test/plan`);
  // The bubble shows before the server stores the send; wait for that before reloading.
  const stored = page.waitForResponse(
    (response) => response.url().includes("/rpc/threads/send") && response.ok(),
  );
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await stored;
  const bubble = page.getByTestId("message-user-bubble").filter({ hasText: message });
  await expect(bubble).toBeVisible();

  for (const theme of ["dark", "light"]) {
    await page.evaluate((theme) => localStorage.setItem("rakazo.uiAppearance", theme), theme);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const ink = await themeColor(page, "chat-user-foreground");
    await expect(bubble).toHaveCSS("color", ink);
    const link = bubble.getByRole("link");
    await expect(link).toHaveCSS("color", ink);
    await expect(link.locator(".rk-chat-link-label")).toHaveCSS(
      "text-decoration-line",
      "underline",
    );
    await expect(bubble).toHaveCSS("background-color", await themeColor(page, "chat-user"));
    const bar = page.getByTestId("composer-bar");
    const send = bar.getByRole("button", { name: "Send message", exact: true });
    await expect(bar).toHaveCSS("background-color", await themeColor(page, "composer"));
    await expect(send).toBeDisabled();
    await expect(send).toHaveCSS("opacity", "0.4");
    await captureScreenshot(page, testInfo, `chat-bubble-${theme}`);
    await composer.fill("And the week after.");
    await expect(send).toBeEnabled();
    await expect(send).toHaveCSS("opacity", "1");
    await expect(send).toHaveCSS("background-color", await themeColor(page, "composer-foreground"));
    await expect(send).toHaveCSS("color", await themeColor(page, "composer"));
    await captureScreenshot(page, testInfo, `chat-send-button-${theme}`);
    await composer.fill("");
  }
});
