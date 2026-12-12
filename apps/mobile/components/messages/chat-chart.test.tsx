// @vitest-environment jsdom

import { chartLayout } from "@rakazo/chat-ui/chart";
import type { ChatChart } from "@rakazo/contracts";
import { mobileLightTokens } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

type Touch = (event: { nativeEvent: { locationX: number } }) => void;

const touch = vi.hoisted(() => ({ start: undefined as undefined | Touch }));

vi.mock("react-native", () => ({
  View: ({
    children,
    onTouchStart,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onTouchStart?: Touch;
    accessibilityLabel?: string;
  }) => {
    if (onTouchStart) touch.start = onTouchStart;
    return createElement("div", { "aria-label": accessibilityLabel }, children);
  },
  Text: ({ children }: { children?: ReactNode }) => createElement("span", null, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock("react-native-svg", () => {
  const element = ({ children }: { children?: ReactNode }) => createElement("i", null, children);
  return {
    default: element,
    Circle: element,
    G: element,
    Line: element,
    Path: element,
    Rect: element,
    Text: element,
  };
});

import { ChatChartView } from "./chat-chart";

const chart: ChatChart = {
  type: "bar",
  title: "Sales",
  unit: "$",
  labels: ["Mon", "Tue"],
  series: [{ label: "Units", values: [3, 5] }],
};

it("reads the exact figures at the touched point and drops them when the touch leaves the plot", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => {
    root.render(<ChatChartView chart={chart} palette={mobileLightTokens} />);
  });
  expect(container.querySelector("[aria-label]")?.getAttribute("aria-label")).toBe(
    "Sales. Units: Mon $3 – Tue $5",
  );
  const layout = chartLayout(chart, 320);

  await act(async () => touch.start?.({ nativeEvent: { locationX: layout.points[1]!.x } }));
  // The series name appears only in the card.
  expect(container.textContent).toContain("Units$5");

  await act(async () => touch.start?.({ nativeEvent: { locationX: 0 } }));
  expect(container.textContent).not.toContain("Units");
  await act(async () => root.unmount());
});
