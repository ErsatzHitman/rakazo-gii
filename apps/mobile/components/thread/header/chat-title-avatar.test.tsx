// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileBot } from "../../../lib/api/mobile-types";
import { CHAT_TITLE_AVATAR_SIZE, ChatTitleAvatar } from "./chat-title-avatar";

vi.mock("react-native", () => ({
  StyleSheet: { create: <T,>(styles: T) => styles },
  View: ({
    children,
    style,
  }: {
    children?: ReactNode;
    style?: { width?: number; backgroundColor?: string };
  }) =>
    createElement(
      "span",
      { "data-width": style?.width, "data-fill": style?.backgroundColor },
      children,
    ),
}));
vi.mock("../../bots/bot-avatar", () => ({
  BotAvatar: ({ color, size, muted }: { color: string; size: number; muted: boolean }) =>
    createElement("i", { "data-color": color, "data-size": size, "data-muted": String(muted) }),
}));
vi.mock("../../../lib/native/native", () => ({
  useThemedStyles: <T,>(factory: () => T) => factory(),
}));
vi.mock("../../../lib/appearance/appearance", () => ({
  mobileTokens: () => ({ secondary: "secondary-fill" }),
}));

const helper = {
  id: "bot-1",
  name: "Chief of Staff",
  color: "#2A92FE::shape_2",
  notifyOnFinish: false,
  status: "idle",
  spaceId: "space-1",
} as MobileBot;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const render = (bot?: MobileBot) =>
  act(() => root.render(<ChatTitleAvatar bot={bot} status={undefined} composing={false} />));
const avatar = () => container.querySelector("i");
const slot = () => container.querySelector("span");

it("draws the bot's avatar at the title's size, muted when it does not notify", () => {
  render(helper);
  expect(avatar()?.getAttribute("data-color")).toBe(helper.color);
  expect(avatar()?.getAttribute("data-size")).toBe(String(CHAT_TITLE_AVATAR_SIZE));
  expect(avatar()?.getAttribute("data-muted")).toBe("true");
});

it("holds the avatar's place at its final size until the bot arrives", () => {
  render();
  expect(avatar()).toBeNull();
  expect(slot()?.getAttribute("data-width")).toBe(String(CHAT_TITLE_AVATAR_SIZE));
  // A plain circle in the shared grey fill, visible on the capsule in both themes.
  expect(slot()?.getAttribute("data-fill")).toBe("secondary-fill");
  render(helper);
  expect(slot()).toBeNull();
  expect(avatar()?.getAttribute("data-size")).toBe(String(CHAT_TITLE_AVATAR_SIZE));
});
