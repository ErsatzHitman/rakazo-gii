// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CallState } from "../../lib/calls/call-session";
import { endCall, stopCallWork } from "../../lib/calls/call-session";
import { CallCard } from "./CallCard";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw(parts, ...values),
  }),
}));
vi.mock("@rakazo/ui-web", () => ({
  BotAvatar: () => null,
  cn: (...classes: unknown[]) => classes.filter(Boolean).join(" "),
  defaultBotAvatarValue: () => "",
  Button: ({ children, ...props }: { children: ReactNode }) => (
    <button {...props}>{children}</button>
  ),
}));
vi.mock("./orb/CallOrb", () => ({
  default: ({ state }: { state: string }) => <svg data-testid="call-orb" data-state={state} />,
}));
vi.mock("react-router-dom", () => ({ useNavigate: () => vi.fn(), useParams: () => ({}) }));
let session: CallState | null = null;
vi.mock("../../lib/calls/call-session", () => ({
  endCall: vi.fn(),
  setCallMinimized: vi.fn(),
  stopCallWork: vi.fn(),
  toggleMute: vi.fn(),
  toggleTranscript: vi.fn(),
  useCallSession: () => session,
}));

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let composer: HTMLTextAreaElement;
/** Below md the call view covers the app. */
function viewport(width: number) {
  vi.stubGlobal("innerWidth", width);
  vi.stubGlobal("matchMedia", () => ({
    matches: width < 768,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}
/** Base UI moves focus a microtask and an animation frame after a change. */
async function flushFocus() {
  await act(() => vi.advanceTimersByTimeAsync(50));
}
function render(call: Partial<CallState> | null) {
  session = call
    ? ({
        botId: "bot-1",
        botName: "Test bot",
        phase: "listening",
        exchanges: [],
        ...call,
      } as CallState)
    : null;
  act(() => root.render(<CallCard onSettings={vi.fn()} />));
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  container = document.createElement("div");
  composer = document.createElement("textarea");
  document.body.append(container, composer);
  composer.focus();
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  composer.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("takes focus on a phone screen, shuts out the app behind it, and gives focus back", async () => {
  viewport(375);
  render({});
  await flushFocus();
  const view = document.querySelector('[data-testid="call-view"]');
  expect(view?.getAttribute("role")).toBe("dialog");
  expect(view?.contains(document.activeElement)).toBe(true);
  expect(composer.closest('[aria-hidden="true"]')).not.toBeNull();
  render({ minimized: true });
  await flushFocus();
  expect(document.activeElement).toBe(composer);
  expect(composer.closest('[aria-hidden="true"]')).toBeNull();
});

it("still hangs up on Escape on a phone screen", async () => {
  viewport(375);
  render({});
  await flushFocus();
  act(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
  expect(endCall).toHaveBeenCalledOnce();
});

it("leaves focus in the app beside the desktop card", async () => {
  viewport(1024);
  render({});
  await flushFocus();
  expect(container.querySelector('[data-testid="call-view"]')).not.toBeNull();
  expect(document.activeElement).toBe(composer);
  expect(composer.closest('[aria-hidden="true"]')).toBeNull();
});

it("keeps the running clock readable without including ticks in the live status", async () => {
  viewport(1024);
  vi.setSystemTime(31_000);
  render({ phase: "thinking", connectedAt: 0 });
  const live = container.querySelector('[aria-live="polite"]');
  const clock = [...container.querySelectorAll("span")].find(
    (span) => span.childElementCount === 0 && span.textContent === "00:31",
  );
  expect(clock).toBeDefined();
  expect(clock?.closest('[aria-live], [aria-hidden="true"]')).toBeNull();
  expect(live?.textContent).toBe("Thinking");

  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(clock?.textContent).toBe("00:32");
  expect(live?.textContent).toBe("Thinking");

  render({ phase: "speaking", connectedAt: 0 });
  expect(container.querySelector('[aria-live="polite"]')).toBe(live);
  expect(live?.textContent).toBe("Speaking");
});

it("announces Calling without showing a clock before connection", () => {
  viewport(1024);
  render({ phase: "ringing", connectedAt: null });
  expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe("Calling…");
  expect(container.textContent).not.toMatch(/\d{2}:\d{2}/);
});

it("consumes call Escape before underlying document handlers", async () => {
  viewport(375);
  render({});
  await flushFocus();
  const underlyingClose = vi.fn();
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape" && !event.defaultPrevented) underlyingClose();
  };
  document.addEventListener("keydown", onKey);
  act(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
  document.removeEventListener("keydown", onKey);
  expect(endCall).toHaveBeenCalledOnce();
  expect(underlyingClose).not.toHaveBeenCalled();
});

const bars = () => container.querySelectorAll("span.animate-pulse");
const orb = () => container.querySelector('[data-testid="call-orb"]');
const stopButton = () => container.querySelector<HTMLButtonElement>('button[aria-label="Stop"]');
/** The orb loads as its own chunk. */
const orbLoaded = () => act(() => vi.advanceTimersByTimeAsync(0));

it("shows the orb instead of the bars on a live call", async () => {
  viewport(1024);
  render({ phase: "listening", connectedAt: 0 });
  expect(bars()).toHaveLength(5);
  expect(orb()).toBeNull();

  render({ phase: "speaking", connectedAt: 0, live: "live" });
  await orbLoaded();
  expect(bars()).toHaveLength(0);
  expect(orb()?.getAttribute("data-state")).toBe("speaking");
});

it("shows Connecting until the live call is up, and Calling while it still rings", async () => {
  viewport(1024);
  render({ phase: "listening", connectedAt: 0, live: "connecting" });
  await orbLoaded();
  expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe("Connecting…");
  expect(orb()?.getAttribute("data-state")).toBe("connecting");

  render({ phase: "ringing", connectedAt: null, live: "connecting" });
  expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe("Calling…");
});

it("offers Stop only while the bot is working on a live call", async () => {
  viewport(1024);
  render({ phase: "thinking", connectedAt: 0, live: "live", work: "idle" });
  await orbLoaded();
  expect(stopButton()).toBeNull();

  render({ phase: "thinking", connectedAt: 0, live: "live", work: "working" });
  expect(orb()?.getAttribute("data-state")).toBe("working");
  expect(stopButton()).not.toBeNull();
  act(() => stopButton()?.click());
  expect(stopCallWork).toHaveBeenCalledOnce();

  render({ phase: "thinking", connectedAt: 0, work: "working" });
  expect(stopButton()).toBeNull();
});

it("shows what is being said as the caption of a live call", async () => {
  viewport(1024);
  render({ phase: "speaking", connectedAt: 0, live: "live", caption: "", heard: "Book it" });
  await orbLoaded();
  expect(container.textContent).toContain("Book it");

  render({
    phase: "speaking",
    connectedAt: 0,
    live: "live",
    caption: "Booking now",
    heard: "Book it",
  });
  expect(container.textContent).toContain("Booking now");
  expect(container.textContent).not.toContain("Book it");

  // A turn-based call keeps showing only its own caption.
  render({ phase: "listening", connectedAt: 0, caption: "", heard: "Book it" });
  expect(container.textContent).not.toContain("Book it");
});
