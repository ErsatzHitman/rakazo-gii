// @vitest-environment jsdom
import { mobileLightTokens } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

type WebViewProps = {
  source?: { html: string };
  dataDetectorTypes?: unknown;
  containerStyle?: unknown;
  onShouldStartLoadWithRequest?: unknown;
  onMessage?: (event: { nativeEvent: { data: string } }) => void;
};

const webview = vi.hoisted(() => ({
  props: undefined as undefined | WebViewProps,
  all: [] as WebViewProps[],
}));

vi.mock("react-native", () => ({
  View: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  Modal: ({ children }: { children?: ReactNode }) => createElement("rn-modal", null, children),
  Pressable: ({
    accessibilityLabel,
    onPress,
  }: {
    accessibilityLabel?: string;
    onPress?: () => void;
  }) =>
    createElement("button", { type: "button", "aria-label": accessibilityLabel, onClick: onPress }),
  StyleSheet: {
    create: (styles: unknown) => styles,
    flatten: (style: unknown): unknown =>
      Array.isArray(style) ? Object.assign({}, ...style.map((part) => part ?? {})) : style,
    hairlineWidth: 1,
  },
}));
vi.mock("react-native-webview", () => ({
  WebView: (props: WebViewProps) => {
    webview.props = props;
    webview.all.push(props);
    return createElement("rn-webview");
  },
}));
vi.mock("../../lib/api/api", () => ({
  currentApiBase: () => "https://api.example.test",
  subscribeApiBase: () => () => {},
}));

vi.mock("../native/native-symbol", () => ({ NativeSymbol: () => null }));
vi.mock("../native/sheet-bar", () => import("../native/sheet-bar.test-support"));
vi.mock("../../lib/layout/side-insets", () => ({ useSheetPadding: () => ({}) }));

import { StyleSheet } from "react-native";
import { MermaidDiagram } from "./mermaid-diagram";

async function renderDiagram() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  webview.all = [];
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <MermaidDiagram
        source={"flowchart TD\n  A --> B\n  B --> C"}
        palette={mobileLightTokens}
        colorScheme="light"
        fallback={null}
      />,
    ),
  );
  return Object.assign(root, { container });
}

function draw() {
  return act(async () =>
    webview.props?.onMessage?.({
      nativeEvent: { data: JSON.stringify({ type: "drawn", height: 240 }) },
    }),
  );
}

// Android's native WebView reads the prop as a list without converting it, and a plain string
// crashes the app as the WebView is created; only the iOS wrapper accepts a string.
it("gives the WebView its data detector types as a list", async () => {
  const root = await renderDiagram();

  expect(webview.props?.dataDetectorTypes).toEqual(["none"]);
  await act(async () => root.unmount());
});

// The WebView's own container is `flex: 1` with no height, which a chat bubble laid out at an exact
// size (Android's markdown slots) squeezes to nothing, leaving an empty card.
it("gives the drawn diagram's WebView container the diagram's height", async () => {
  const root = await renderDiagram();
  await act(async () =>
    webview.props?.onMessage?.({
      nativeEvent: { data: JSON.stringify({ type: "drawn", height: 240 }) },
    }),
  );

  expect(StyleSheet.flatten(webview.props?.containerStyle as never)).toMatchObject({
    flex: 0,
    height: 240,
  });
  await act(async () => root.unmount());
});

it("opens a drawn diagram full screen in a zoomable page that keeps the inline policy", async () => {
  const root = await renderDiagram();
  const expand = () => root.container.querySelector('button[aria-label="Expand diagram"]');
  // Still drawing: the code block shows, with nothing to expand.
  expect(expand()).toBeNull();

  await draw();
  await act(async () => expand()?.dispatchEvent(new MouseEvent("click", { bubbles: true })));

  const zoomable = (props: WebViewProps) => props.source?.html.includes("user-scalable=yes");
  const viewer = webview.all.find(zoomable);
  expect(viewer).toBeDefined();
  expect(webview.all.filter((props) => !zoomable(props))).not.toHaveLength(0);
  expect(viewer?.onShouldStartLoadWithRequest).toBe(webview.all[0]?.onShouldStartLoadWithRequest);

  await act(async () =>
    root.container
      .querySelector("rn-modal button")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true })),
  );
  expect(root.container.querySelector("rn-modal")).toBeNull();
  await act(async () => root.unmount());
});
