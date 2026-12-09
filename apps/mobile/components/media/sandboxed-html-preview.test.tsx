// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const webView = vi.hoisted(() => vi.fn());
const platform = vi.hoisted(() => ({ OS: "ios" }));
vi.mock("react-native", () => ({
  Platform: platform,
  View: ({ children }: { children?: ReactNode }) => children,
  StyleSheet: { create: <T,>(styles: T) => styles },
}));
vi.mock("react-native-webview", () => ({
  WebView: (props: object) => {
    webView(props);
    return null;
  },
}));

import { SandboxedHtmlPreview } from "./sandboxed-html-preview";

function renderedWebViewProps(): Record<string, unknown> {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(SandboxedHtmlPreview, { html: "<p>hi</p>" })));
  act(() => root.unmount());
  return webView.mock.calls.at(-1)?.[0];
}

afterEach(() => {
  platform.OS = "ios";
});

it("scrolls the document with the normal iOS deceleration", () => {
  expect(renderedWebViewProps()).toMatchObject({ decelerationRate: "normal" });
});

it("gives the Android WebView no deceleration, which it reads only as a number", () => {
  platform.OS = "android";
  expect(renderedWebViewProps().decelerationRate).toBeUndefined();
});
