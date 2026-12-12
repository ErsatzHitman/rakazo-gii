// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileBot } from "../../../lib/api/mobile-types";
import type { ChatTitle } from "./chat-header-title";
import { ChatHeaderTitle, publishChatTitle } from "./chat-header-title";

const push = vi.hoisted(() => vi.fn());
vi.mock("react-native", () => ({
  Pressable: ({
    children,
    disabled,
    accessibilityLabel,
    onPress,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    accessibilityLabel?: string;
    onPress?: () => void;
  }) =>
    createElement(
      "button",
      { type: "button", disabled, "aria-label": accessibilityLabel, onClick: onPress },
      children,
    ),
}));
vi.mock("expo-router", () => ({ useRouter: () => ({ push }) }));
vi.mock("../../native/glass-surface", () => ({
  GlassSurface: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
}));
vi.mock("./chat-title-avatar", () => ({
  CHAT_TITLE_AVATAR_SIZE: 28,
  ChatTitleAvatar: ({ bot, status }: { bot?: { color: string }; status?: string }) =>
    createElement("i", { "data-color": bot?.color ?? "slot", "data-status": status }),
}));
vi.mock("./chat-title-label", () => ({
  ChatTitleLabel: ({ label, placeholder }: { label: string; placeholder: boolean }) =>
    createElement("b", { "data-placeholder": String(placeholder) }, label),
}));
vi.mock("./thread-header-styles", () => ({ createThreadHeaderStyles: () => ({}) }));
vi.mock("../../../lib/native/native", () => ({ useThemedStyles: () => ({}) }));

const chief = {
  id: "bot-1",
  name: "Chief of Staff",
  color: "#2A92FE::shape_2",
  status: "running",
  spaceId: "space-1",
} as MobileBot;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  push.mockClear();
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
const published = (color: string): ChatTitle => ({
  bot: { ...chief, color },
  status: undefined,
  composing: false,
  name: "Chief of Staff",
  opens: { pathname: "/bot-profile", params: { botId: "bot-1", name: "Chief of Staff" } },
});
const avatar = () => container.querySelector("i");
const name = () => container.querySelector("b");
const button = () => container.querySelector("button")!;

it("names the Chief of Staff and opens nothing before the conversation publishes", () => {
  act(() => root.render(<ChatHeaderTitle routeKey="home-1" />));
  expect(avatar()?.getAttribute("data-color")).toBe("slot");
  expect(name()?.textContent).toBe("Chief of Staff");
  expect(name()?.getAttribute("data-placeholder")).toBe("true");
  expect(button().disabled).toBe(true);
});

it("shows what the open conversation publishes and opens its profile", () => {
  act(() => root.render(<ChatHeaderTitle routeKey="home-1" />));
  let clear = () => {};
  act(() => {
    clear = publishChatTitle("home-1", published("#FF781C"));
  });
  expect(avatar()?.getAttribute("data-color")).toBe("#FF781C");
  expect(name()?.getAttribute("data-placeholder")).toBe("false");
  act(() => button().click());
  expect(push).toHaveBeenCalledWith({
    pathname: "/bot-profile",
    params: { botId: "bot-1", name: "Chief of Staff" },
  });
  act(() => clear());
  expect(avatar()?.getAttribute("data-color")).toBe("slot");
});

it("clears the announced activity when the conversation goes idle", () => {
  act(() => root.render(<ChatHeaderTitle routeKey="active" />));
  const title = published(chief.color);
  let clear = () => {};
  act(() => {
    publishChatTitle("active", { ...title, status: "running" });
  });
  expect(button().getAttribute("aria-label")).toBe("Chief of Staff, Working");
  act(() => {
    clear = publishChatTitle("active", title);
  });
  expect(button().getAttribute("aria-label")).toBe("Chief of Staff");
  act(() => clear());
});

it("keeps each screen's title its own, even for two screens of the same conversation", () => {
  act(() =>
    root.render(
      <>
        <ChatHeaderTitle routeKey="home-a" />
        <ChatHeaderTitle routeKey="home-b" />
      </>,
    ),
  );
  const colors = () =>
    Array.from(container.querySelectorAll("i"), (mark) => mark.getAttribute("data-color"));
  let clearA = () => {};
  let clearB = () => {};
  act(() => {
    clearA = publishChatTitle("home-a", published("#AAAAAA"));
  });
  expect(colors()).toEqual(["#AAAAAA", "slot"]);
  act(() => {
    clearB = publishChatTitle("home-b", published("#BBBBBB"));
  });
  expect(colors()).toEqual(["#AAAAAA", "#BBBBBB"]);
  // The leaving screen withdraws only its own title.
  act(() => clearA());
  expect(colors()).toEqual(["slot", "#BBBBBB"]);
  act(() => clearB());
  expect(colors()).toEqual(["slot", "slot"]);
});
