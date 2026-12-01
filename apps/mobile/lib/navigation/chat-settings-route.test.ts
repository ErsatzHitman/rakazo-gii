import { expect, it } from "vitest";
import { chatSettingsRoute, chatTitleRoute } from "./chat-settings-route";

it("opens the bot's settings from the conversation", () => {
  expect(chatSettingsRoute({ botId: "bot-1" })).toEqual({
    pathname: "/bot-settings",
    params: { botId: "bot-1" },
  });
  expect(chatSettingsRoute({})).toBeNull();
});

it("opens the bot's profile from the title, named before the bot loads", () => {
  expect(chatTitleRoute({ botId: "bot-1", name: "Helper" })).toEqual({
    pathname: "/bot-profile",
    params: { botId: "bot-1", name: "Helper" },
  });
  expect(chatTitleRoute({ botId: "bot-1" })).toEqual({
    pathname: "/bot-profile",
    params: { botId: "bot-1", name: "" },
  });
  expect(chatTitleRoute({})).toBeNull();
});
