import type { ChatChart } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { chartLayout, indexAt } from "./chart";

const line = (
  values: (number | null)[],
  labels = values.map((_, index) => `p${index}`),
): ChatChart => ({ type: "line", labels, series: [{ label: "s", values }] });

describe("chartLayout", () => {
  it("breaks the line at a gap and dots a value left alone", () => {
    const { lines, area } = chartLayout(line([1, 2, null, 4, null, 6, 7]), 400);
    expect(lines[0]?.path.match(/M/g)).toHaveLength(3);
    expect(lines[0]?.dots).toHaveLength(1);
    // A fill under a broken line would bridge the gap.
    expect(area).toBe("");
    expect(chartLayout(line([1, 2, 3]), 400).area).not.toBe("");
  });

  it("draws a negative bar down from the zero line", () => {
    const chart: ChatChart = {
      type: "bar",
      labels: ["a", "b"],
      series: [{ label: "s", values: [4, -4] }],
    };
    const [up, down] = chartLayout(chart, 400).bars;
    expect(down!.y).toBeCloseTo(up!.y + up!.height);
    expect(down!.height).toBeCloseTo(up!.height);
  });

  it("keeps a long label whole in the tooltip and short on the axis", () => {
    const label = "A very long label for one point";
    const layout = chartLayout(line([1, 2], [label, "b"]), 400);
    expect(layout.points[0]?.title).toBe(label);
    expect(layout.labels[0]?.text.length).toBeLessThan(label.length);
  });

  it("shows a dash for a missing value and describes the series by data alone", () => {
    const chart = {
      type: "line",
      unit: "%",
      labels: ["Jan", "Feb"],
      series: [
        { label: "A", values: [10, 20] },
        { label: "B", values: [null, 5] },
      ],
    } satisfies ChatChart;
    const layout = chartLayout(chart, 400);
    expect(layout.points[0]?.rows.map((row) => row.text)).toEqual(["10%", "–"]);
    expect(layout.summary).toBe("A: Jan 10% – Feb 20%; B: Feb 5%");
  });
});

describe("indexAt", () => {
  it("picks the nearest point and nothing outside the plot", () => {
    const layout = chartLayout(line([1, 2, 3, 4]), 400);
    const [first, , third] = layout.points;
    expect(indexAt(layout, first!.x - 3)).toBe(0);
    expect(indexAt(layout, third!.x + 3)).toBe(2);
    expect(indexAt(layout, layout.left - 40)).toBeNull();
    expect(indexAt(layout, layout.right + 20)).toBeNull();
  });
});
