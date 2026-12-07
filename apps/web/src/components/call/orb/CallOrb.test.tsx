// @vitest-environment jsdom
import type { LiveOrbState } from "@rakazo/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CallOrb from "./CallOrb";

vi.mock("@rakazo/ui-web", () => ({
  cn: (...classes: unknown[]) => classes.filter(Boolean).join(" "),
  defaultBotAvatarValue: (color: string) => color || "inherit",
}));

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const raf = vi.fn((_callback: FrameRequestCallback) => 1);
const cancel = vi.fn();

function reducedMotion(reduced: boolean) {
  vi.stubGlobal("matchMedia", () => ({
    matches: reduced,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

function pageVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

function render(state: LiveOrbState) {
  act(() => root.render(<CallOrb state={state} color="" />));
}

const svg = () => container.querySelector("svg");
const layerOpacity = (index: number) => svg()?.children[index]?.getAttribute("opacity");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", raf);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  reducedMotion(false);
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  Reflect.deleteProperty(document, "visibilityState");
  vi.unstubAllGlobals();
});

it("labels itself with the state it shows and hides from assistive technology", () => {
  render("working");
  expect(svg()?.getAttribute("data-state")).toBe("working");
  expect(svg()?.getAttribute("aria-hidden")).toBe("true");
  render("muted");
  expect(svg()?.getAttribute("data-state")).toBe("muted");
});

it("runs no animation frames when the person asked for less motion, and shows one still layer", () => {
  reducedMotion(true);
  render("speaking");
  expect(raf).not.toHaveBeenCalled();
  expect(layerOpacity(2)).toBe("1.00");
  expect(layerOpacity(1)).toBe("0.00");

  render("muted");
  expect(raf).not.toHaveBeenCalled();
  expect(layerOpacity(5)).toBe("1.00");
  expect(layerOpacity(2)).toBe("0.00");
});

it("animates by one frame loop and stops it when it goes away", () => {
  render("listening");
  expect(raf).toHaveBeenCalledOnce();
  act(() => root.unmount());
  expect(cancel).toHaveBeenCalled();
  root = createRoot(container);
});

it("pauses while the page is hidden and resumes when it is shown again", () => {
  render("listening");
  expect(raf).toHaveBeenCalledOnce();

  pageVisibility("hidden");
  expect(cancel).toHaveBeenCalled();
  expect(raf).toHaveBeenCalledOnce();

  pageVisibility("visible");
  expect(raf).toHaveBeenCalledTimes(2);
});
