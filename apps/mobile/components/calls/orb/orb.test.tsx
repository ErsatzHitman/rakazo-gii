// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const motion = vi.hoisted(() => ({
  reduced: true,
  values: [] as Array<{ value: unknown }>,
  frameActive: [] as boolean[],
}));

vi.mock("react-native", () => ({
  View: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
}));
vi.mock("react-native-svg", () => {
  const shape = (tag: string) => (props: Record<string, unknown>) =>
    createElement(tag, {
      "data-r": String(props.r),
      "data-stroke": String(props.stroke),
      "data-fill": String(props.fill),
    });
  return {
    default: ({ children }: { children?: ReactNode }) => createElement("svg", null, children),
    Circle: shape("circle"),
  };
});
vi.mock("react-native-reanimated", () => {
  const sharedValue = (initial: unknown) => {
    const value = { value: initial };
    motion.values.push(value);
    return value;
  };
  return {
    default: { createAnimatedComponent: (component: unknown) => component },
    useReducedMotion: () => motion.reduced,
    useSharedValue: sharedValue,
    useAnimatedProps: (read: () => Record<string, unknown>) => read(),
    useFrameCallback: () => ({
      setActive: (active: boolean) => void motion.frameActive.push(active),
    }),
    withTiming: (target: unknown) => target,
  };
});

import { publishLevels, resetLevels } from "../../../lib/calls/live/live-levels";
import { LiveOrb } from "./LiveOrb";

afterEach(() => {
  motion.values = [];
  motion.frameActive = [];
  resetLevels();
});

describe("LiveOrb", () => {
  it("draws a ring, a core and an arc in the bot's colour only", () => {
    const html = renderToStaticMarkup(
      createElement(LiveOrb, { state: "working", color: "#336699" }),
    );
    const circles = html.match(/<circle[^>]*>/g) ?? [];
    expect(circles).toHaveLength(3);
    expect(html).toContain('data-stroke="#336699"');
    expect(html).toContain('data-fill="#336699"');
    expect(html).not.toMatch(/#(?!336699)[0-9a-f]{6}/i);
  });

  it("stands still under reduced motion and takes no level updates", async () => {
    motion.reduced = true;
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(LiveOrb, { state: "speaking", color: "#336699" }));
    });
    expect(motion.frameActive.at(-1)).toBe(false);
    const before = motion.values.map((entry) => entry.value);
    publishLevels({ mic: 0.4, out: 0.9 });
    expect(motion.values.map((entry) => entry.value)).toEqual(before);
    await act(async () => root.unmount());
  });

  it("writes levels into shared values without rendering again", async () => {
    motion.reduced = false;
    const container = document.createElement("div");
    const root = createRoot(container);
    let renders = 0;
    function Probe() {
      renders += 1;
      return createElement(LiveOrb, { state: "speaking", color: "#336699" });
    }
    await act(async () => {
      root.render(createElement(Probe));
    });
    const rendered = renders;
    expect(motion.frameActive.at(-1)).toBe(true);
    await act(async () => {
      publishLevels({ mic: 0.4, out: 0.9 });
    });
    expect(motion.values.map((entry) => entry.value)).toEqual(expect.arrayContaining([0.4, 0.9]));
    expect(renders).toBe(rendered);
    await act(async () => root.unmount());
    publishLevels({ mic: 0.1, out: 0.1 });
    expect(motion.values.map((entry) => entry.value)).not.toContain(0.1);
  });
});
