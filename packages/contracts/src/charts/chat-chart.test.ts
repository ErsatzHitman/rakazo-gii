import { describe, expect, it } from "vitest";
import { CHAT_CHART_SOURCE_MAX, isChartFence, parseChatChart } from "./chat-chart.js";

const chart = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: "line",
    title: "Revenue",
    unit: "$",
    labels: ["Jan", "Feb", "Mar"],
    series: [{ label: "2025", values: [12, 15, null] }],
    ...overrides,
  });

const names = (count: number) => Array.from({ length: count }, (_, index) => `l${index}`);

function series(count: number, labels: number) {
  return Array.from({ length: count }, (_, index) => ({
    label: `s${index}`,
    values: Array.from({ length: labels }, () => 1),
  }));
}

describe("parseChatChart", () => {
  it("reads a spec with a gap in its values", () => {
    expect(parseChatChart(chart())?.series[0]?.values).toEqual([12, 15, null]);
    expect(parseChatChart(chart({ type: "bar" }))?.type).toBe("bar");
  });

  it("cuts text over its limit with an ellipsis instead of refusing the chart", () => {
    const parsed = parseChatChart(
      chart({
        title: "t".repeat(100),
        unit: "u".repeat(20),
        labels: ["l".repeat(50)],
        series: [{ label: "s".repeat(50), values: [1] }],
      }),
    );
    expect([parsed?.title, parsed?.unit, parsed?.labels[0], parsed?.series[0]?.label]).toEqual([
      `${"t".repeat(79)}…`,
      `${"u".repeat(11)}…`,
      `${"l".repeat(39)}…`,
      `${"s".repeat(39)}…`,
    ]);
  });

  it.each([
    ["JSON that is cut off", '{"type":"line","labels":["a"'],
    ["a key the spec does not have", chart({ color: "red" })],
    ["an unknown type", chart({ type: "pie" })],
    ["a series shorter than its labels", chart({ series: [{ label: "a", values: [1] }] })],
    [
      "more bars than a phone can show",
      chart({ type: "bar", labels: names(16), series: series(4, 16) }),
    ],
    ["a source over the size limit", chart({ title: "x".repeat(CHAT_CHART_SOURCE_MAX) })],
    ["an infinite figure", chart().replace("12", "1e999")],
  ])("is not a chart for %s", (_case, source) => {
    expect(parseChatChart(source)).toBeUndefined();
  });
});

describe("isChartFence", () => {
  it("matches the first word of the info string, in any case", () => {
    expect(isChartFence("chart")).toBe(true);
    expect(isChartFence(' Chart title="x"')).toBe(true);
    expect(isChartFence("charts")).toBe(false);
    expect(isChartFence(undefined)).toBe(false);
  });
});
