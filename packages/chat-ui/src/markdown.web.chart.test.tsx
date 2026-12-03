// @vitest-environment jsdom

import type { ChatChart } from "@rakazo/contracts";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chartLayout } from "./chart";
import { ChatMarkdown } from "./markdown.web";

const CHART: ChatChart = {
  type: "line",
  title: "Revenue",
  unit: "$",
  labels: ["Jan", "Feb", "Mar"],
  series: [
    { label: "2025", values: [12, 1500, null] },
    { label: "2024", values: [10, 11, 12] },
  ],
};
const SOURCE = JSON.stringify(CHART);
const fence = (source: string, closed = true) => `\`\`\`chart\n${source}${closed ? "\n```" : ""}`;

let container: HTMLDivElement;
let root: Root;

async function render(markdown: string, streaming = false) {
  await act(async () => {
    root.render(<ChatMarkdown streaming={streaming}>{markdown}</ChatMarkdown>);
  });
}

const drawn = () => container.querySelector('[data-testid="chat-chart"] svg');

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

describe("web markdown charts", () => {
  it("draws a closed chart fence in place of its code, and copies the source", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await render(`Before\n\n${fence(SOURCE)}\n\nAfter`);
    // The code block holds the place until the chart's code has loaded.
    await vi.waitFor(() => expect(drawn()).not.toBeNull());

    expect(drawn()?.getAttribute("aria-label")).toBe(
      "Revenue. 2025: Jan $12 – Feb $1,500; 2024: Jan $10 – Mar $12",
    );
    expect(container.querySelector("pre")).toBeNull();
    expect(container.textContent).toMatch(/Before[\s\S]*Revenue[\s\S]*After/);

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Copy code"]')?.click();
    });
    expect(writeText).toHaveBeenCalledWith(SOURCE);
  });

  it.each([
    ["is not JSON", fence("{ not json"), false],
    ["names an unknown type", fence(JSON.stringify({ ...CHART, type: "pie" })), false],
    ["has not closed yet", fence(SOURCE, false), true],
  ])("keeps a fence that %s as code", async (_case, markdown, streaming) => {
    await render(markdown, streaming);
    await act(async () => {});
    expect(container.querySelector("pre")).not.toBeNull();
    expect(drawn()).toBeNull();
  });

  it("draws the chart once the fence closes", async () => {
    await render(fence(SOURCE, false), true);
    expect(drawn()).toBeNull();
    await render(fence(SOURCE), true);
    await vi.waitFor(() => expect(drawn()).not.toBeNull());
  });

  it("shows the exact figures under the pointer and clears them when it leaves", async () => {
    await render(fence(SOURCE));
    await vi.waitFor(() => expect(drawn()).not.toBeNull());
    const svg = drawn()!;
    const second = chartLayout(CHART, 560).points[1]!;

    await act(async () => {
      svg.dispatchEvent(
        new MouseEvent("pointermove", { bubbles: true, clientX: second.x, clientY: 40 }),
      );
    });
    const tip = container.querySelector(".rk-chat-chart-tip");
    expect(tip?.textContent).toBe("Feb2025$1,5002024$11");

    await act(async () => {
      svg.dispatchEvent(new MouseEvent("pointerout", { bubbles: true }));
      svg.dispatchEvent(new MouseEvent("pointerleave"));
    });
    expect(container.querySelector(".rk-chat-chart-tip")).toBeNull();
  });
});
