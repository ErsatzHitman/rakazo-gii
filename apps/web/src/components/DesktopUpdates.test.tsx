// @vitest-environment jsdom
import type { DesktopUpdateState } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import { Toaster } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopUpdateSection, DesktopUpdatesProvider } from "./DesktopUpdates";

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original<object>()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

const idle: DesktopUpdateState = {
  phase: "idle",
  currentVersion: "1.0.0",
  availableVersion: null,
  percent: null,
  message: null,
  checkedAt: "2026-01-01T00:00:00Z",
};
const ready: DesktopUpdateState = {
  ...idle,
  phase: "ready",
  availableVersion: "1.1.0",
  percent: 100,
};
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const action = () => host.querySelector("button")!;
const status = () => host.querySelector('[role="status"]')?.textContent;
const notice = () => host.querySelector('[aria-label="Desktop update"]');
const click = async (button = action()) => act(async () => button.click());
const refresh = async () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(2_000);
  });

async function later() {
  await click(notice()!.querySelectorAll("button")[1]!);
  // The toast starts its exit before the removal timer runs.
  await refresh();
  await refresh();
  expect(notice()).toBeNull();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function render(initial = idle) {
  const update = {
    state: vi.fn(async () => initial),
    install: vi.fn(async () => initial),
    check: vi.fn(async () => initial),
  };
  vi.stubGlobal("rakazoDesktop", { update });
  await act(async () =>
    root.render(
      <DesktopUpdatesProvider>
        <DesktopUpdateSection />
        <Toaster />
      </DesktopUpdatesProvider>,
    ),
  );
  return update;
}

it("keeps only a previously confirmed check during the cooldown", async () => {
  const update = await render();
  await click();
  expect(status()).toBe("");
  const checked = { ...idle, checkedAt: "2026-01-01T00:01:00Z" };
  update.check.mockResolvedValue(checked);
  await click();
  expect(status()).toBe("Up to date");
  await click();
  expect(status()).toBe("Up to date");
});

it("replaces a manual failure with background progress without prompting to check again", async () => {
  const update = await render();
  update.check.mockResolvedValue({ ...idle, phase: "error", message: "Check failed" });
  await click();
  expect(status()).toBe("Check failed");
  update.state.mockResolvedValue({ ...ready, phase: "downloading", percent: 34 });
  await refresh();
  expect(status()).toBe("34%");
  await refresh();
  expect(notice()).toBeNull();
});

it("shows a delayed install failure after Later, but keeps the failure dismissed on later reads", async () => {
  const update = await render(ready);
  await refresh();
  await later();
  await click();
  await refresh();
  expect(notice()).toBeNull();
  update.state.mockResolvedValue({ ...ready, message: "Staging failed" });
  await refresh();
  await refresh();
  expect(notice()?.textContent).toContain("Staging failed");
  await later();
});

it("keeps delayed failures with the original installer when another Restart is ignored", async () => {
  const update = await render(ready);
  await refresh();
  await later();
  const ignored = { ...ready, installAccepted: false };
  const accepted = { ...ready, installAccepted: true };
  update.install
    .mockResolvedValueOnce(ignored)
    .mockResolvedValueOnce(accepted)
    .mockResolvedValueOnce(ignored);

  // The native menu already started this attempt and will show its own warning.
  await click();
  update.state.mockResolvedValue({ ...ready, message: "Staging failed" });
  await refresh();
  await refresh();
  expect(status()).toBe("Staging failed");
  expect(notice()).toBeNull();

  // Settings owns the retry even after a second tap while staging.
  await click();
  await click();
  await refresh();
  await refresh();
  expect(notice()?.textContent).toContain("Staging failed");
  await later();
});

it("keeps a manual offline explanation until a newer check replaces the silent background result", async () => {
  const update = await render();
  update.check.mockResolvedValue({ ...idle, message: "Could not reach the update server." });
  await click();
  await refresh();
  expect(status()).toBe("Could not reach the update server.");
  expect(notice()).toBeNull();
  update.state.mockResolvedValue({ ...idle, checkedAt: "2026-01-01T01:00:00Z" });
  await refresh();
  expect(status()).toBe("");
});

it("ignores a read started before a manual check", async () => {
  const update = await render();
  const stale = deferred<DesktopUpdateState>();
  update.state.mockReturnValueOnce(stale.promise);
  await refresh();
  update.check.mockResolvedValue({ ...ready, phase: "downloading", percent: 50 });
  await click();
  await act(async () => stale.resolve(ready));
  expect(status()).toBe("50%");
});

it("keeps background transfer failures in Settings", async () => {
  const update = await render({ ...ready, phase: "downloading", percent: 50 });
  update.state.mockResolvedValue({ ...ready, phase: "error", message: "Transfer failed" });
  await refresh();
  await refresh();
  expect(status()).toBe("Transfer failed");
  expect(notice()).toBeNull();
});
