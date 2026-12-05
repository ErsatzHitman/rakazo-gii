import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, openBotPanel, signup } from "../helpers/helpers";

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the Chief's panel lists what it has coming up and cancels one", async ({
  page,
}, testInfo) => {
  let tasks = [
    {
      id: "task-1",
      name: "Prepare for the Thu 10:00 AM meeting",
      runAt: "2027-01-07T09:45:00.000Z",
    },
    {
      id: "task-2",
      name: "Prepare for the Fri 2:00 PM meeting",
      runAt: "2027-01-08T13:45:00.000Z",
    },
  ];
  const cancelled: string[] = [];
  await page.route("**/rpc/upcoming/list", (route) => route.fulfill({ json: { json: tasks } }));
  await page.route("**/rpc/upcoming/cancel", (route) => {
    const { id } = route.request().postDataJSON().json as { id: string };
    cancelled.push(id);
    tasks = tasks.filter((task) => task.id !== id);
    return route.fulfill({ json: { json: { ok: true } } });
  });
  await signup(page, `upcoming-${Date.now()}@rakazo.test`, "password12", "Upcoming");
  await completeOnboarding(page);
  await openBotPanel(page);

  const section = page.getByTestId("bot-upcoming");
  await expect(section.getByText("Coming up")).toBeVisible();
  await expect(section.getByText("Prepare for the Thu 10:00 AM meeting")).toBeVisible();
  await expect(section.getByText("Prepare for the Fri 2:00 PM meeting")).toBeVisible();
  await captureScreenshot(page, testInfo, "upcoming");

  await section
    .getByRole("button", { name: "Cancel Prepare for the Thu 10:00 AM meeting" })
    .click();
  await expect(section.getByText("Prepare for the Thu 10:00 AM meeting")).toHaveCount(0);
  await expect(section.getByText("Prepare for the Fri 2:00 PM meeting")).toBeVisible();
  expect(cancelled).toEqual(["task-1"]);
});
