import { expect, it, vi } from "vitest";
import { nativeTouchTarget } from "../../../lib/native/native-controls";
import { chatRouteHeader } from "./chat-route-header";
import { createThreadHeaderStyles } from "./thread-header-styles";

vi.mock("react-native", () => ({
  Platform: { OS: "ios", Version: 26 },
  StyleSheet: { create: <T>(styles: T) => styles, hairlineWidth: 1 },
}));
vi.mock("../../../lib/appearance/appearance", () => ({
  mobileTokens: () => ({
    background: "background",
    border: "border",
    card: "card",
    foreground: "foreground",
  }),
}));

vi.mock("./chat-header-title", () => ({ ChatHeaderTitle: () => null }));

it("places the assistant in a leading iOS bar item while preserving the native back button", () => {
  const header = chatRouteHeader({ key: "active" });
  const items = header.unstable_headerLeftItems?.({ canGoBack: true, tintColor: "ink" });
  expect(header.headerBackVisible).toBe(true);
  expect(header.headerTitle).toBe("");
  expect(items?.[0]).toMatchObject({ type: "custom", hidesSharedBackground: true });
});

it("leaves the assistant identity open and gives it a full native hit target", () => {
  const { identity } = createThreadHeaderStyles();
  expect(identity).toMatchObject({ minHeight: nativeTouchTarget, minWidth: nativeTouchTarget });
  expect(identity).not.toHaveProperty("backgroundColor");
  expect(identity).not.toHaveProperty("paddingHorizontal");
});

it("lets a long chat name give way to the avatars beside it", () => {
  const { title } = createThreadHeaderStyles();
  expect(title.flexShrink).toBe(1);
});

it("sets the chat title in medium 17 on a 22 line, in the text colour", () => {
  const { title } = createThreadHeaderStyles();
  expect(title).toMatchObject({
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "500",
    color: "foreground",
  });
});
