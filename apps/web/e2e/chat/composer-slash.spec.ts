import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, rpc, signup } from "../helpers/helpers";

test("arrow keys keep the selected command in view in a short window", async ({
  page,
}, testInfo) => {
  await signup(page, `slash-scroll-${Date.now()}@rakazo.test`, "password12", "Slash Owner");
  await completeOnboarding(page);
  await page.setViewportSize({ width: 1024, height: 300 });
  const composer = page.getByRole("combobox", { name: /^Message/ });
  await composer.fill("/settings");
  const commands = page.getByTestId("slash-picker").getByRole("option");
  await expect(commands.first()).toHaveAttribute("aria-selected", "true");
  await composer.press("ArrowUp");
  await expect(commands.last()).toHaveAttribute("aria-selected", "true");
  await expect(commands.last()).toBeInViewport({ ratio: 0.98 });
  await expect(composer).toBeFocused();
  await captureScreenshot(page, testInfo, "composer-slash-scroll");
  await composer.press("ArrowDown");
  await expect(commands.first()).toBeInViewport({ ratio: 0.98 });
});

test("Enter picks the highlighted slash skill instead of sending", async ({ page }, testInfo) => {
  await signup(page, `slash-enter-${Date.now()}@rakazo.test`, "password12", "Slash Owner");
  await completeOnboarding(page);
  const descriptionPrefix = `Review 👍🏽 ${"i".repeat(60)}`;
  await rpc(page, "agentSkills/create", {
    content: [
      "---",
      "name: weekly-review",
      `description: ${descriptionPrefix}👍🏽more`,
      "---",
      "",
      "List what shipped, what slipped, and what is blocked.",
    ].join("\n"),
  });
  await page.reload();
  const composer = page.getByRole("combobox", { name: /^Message/ });
  await composer.fill("/week");
  const skill = page
    .getByTestId("slash-picker")
    .getByRole("option", { name: "Skill weekly-review", exact: true });
  await expect(skill).toHaveAttribute("aria-selected", "true");
  await expect(skill.getByText(`${descriptionPrefix}…`, { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "composer-slash-highlight");
  await composer.press("Enter");
  await expect(page.getByRole("button", { name: "Remove skill weekly-review" })).toBeVisible();
  await expect(composer).toHaveValue("");
  await expect(page.getByText("/week", { exact: true })).toHaveCount(0);
});

test("a slash skill picked mid-message keeps the words around it", async ({ page }, testInfo) => {
  await signup(page, `slash-inline-${Date.now()}@rakazo.test`, "password12", "Slash Owner");
  await completeOnboarding(page);
  await rpc(page, "agentSkills/create", {
    content: [
      "---",
      "name: weekly-review",
      "description: Summarize the week's progress and blockers.",
      "---",
      "",
      "List what shipped, what slipped, and what is blocked.",
    ].join("\n"),
  });
  await page.reload();
  const composer = page.getByRole("combobox", { name: /^Message/ });
  await composer.fill("please run /week");
  await expect(
    page
      .getByTestId("slash-picker")
      .getByRole("option", { name: "Skill weekly-review", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await composer.press("Enter");
  await expect(composer).toHaveValue("please run ");
  await expect(page.getByRole("button", { name: "Remove skill weekly-review" })).toBeVisible();
  await captureScreenshot(page, testInfo, "composer-slash-inline");
});
