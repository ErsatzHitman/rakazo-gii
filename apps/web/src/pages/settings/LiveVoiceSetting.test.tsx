// @vitest-environment jsdom

import { deferred, flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot as createRoot } from "../../lib/query/query-root.test-support";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (parts: TemplateStringsArray) => parts.join("") }),
}));
vi.mock("@rakazo/ui-web", () => ({
  Switch: ({
    checked,
    disabled,
    onCheckedChange,
    "aria-label": label,
  }: {
    checked: boolean;
    disabled?: boolean;
    onCheckedChange: (checked: boolean) => void;
    "aria-label"?: string;
  }) => (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
    />
  ),
}));

const client = vi.hoisted(() => ({
  voice: { status: vi.fn(), live: { setOptIn: vi.fn() } },
}));
vi.mock("../../lib/query/rpc", () => ({
  rpc: client,
  rpcForSpace: () => client,
  createSpaceRpc: () => client,
  selectedSpaceId: () => null,
}));

import { LiveVoiceSetting } from "./LiveVoiceSetting";

const status = (live?: { funding: "operator" | "user"; optedIn: boolean }) => ({
  configured: true,
  ready: true,
  transcribe: true,
  provider: "example",
  voiceId: "voice-1",
  ...(live
    ? { live: { available: true, transports: ["webrtc"], label: "Example live", ...live } }
    : {}),
});

let root: ReturnType<typeof createRoot> | undefined;

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
});

async function render(node: ReactNode = <LiveVoiceSetting scope="account" />) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  root.queryClient.setDefaultOptions({ queries: { retry: false } });
  await act(async () => root?.render(node));
  // The status is read once on mount.
  await act(async () => flush());
  return container;
}

it.each([
  ["a deployment that pays for live itself", status({ funding: "operator", optedIn: true })],
  ["a provider that cannot go live", status()],
])("shows nothing for %s", async (_name, answer) => {
  client.voice.status.mockResolvedValue(answer);
  const container = await render();
  expect(client.voice.status).toHaveBeenCalled();
  expect(container.querySelector('[role="switch"]')).toBeNull();
  expect(container.textContent).toBe("");
});

it("shows the switch for the caller's own key, and saves it and reads the status again", async () => {
  client.voice.status.mockResolvedValueOnce(status({ funding: "user", optedIn: false }));
  client.voice.status.mockResolvedValue(status({ funding: "user", optedIn: true }));
  const saving = deferred<unknown>();
  client.voice.live.setOptIn.mockReturnValue(saving.promise);
  const container = await render();
  const toggle = container.querySelector<HTMLButtonElement>('[role="switch"]');
  expect(toggle?.getAttribute("aria-label")).toBe("Live voice calls");
  expect(toggle?.getAttribute("aria-checked")).toBe("false");

  await act(async () => toggle?.click());
  expect(client.voice.live.setOptIn.mock.calls[0]?.[0]).toEqual({
    scope: "account",
    enabled: true,
  });
  // The switch shows the new choice and is held while it saves.
  expect(toggle?.getAttribute("aria-checked")).toBe("true");
  expect(toggle?.disabled).toBe(true);

  await act(async () => saving.resolve(status({ funding: "user", optedIn: true })));
  await vi.waitFor(() => expect(client.voice.status).toHaveBeenCalledTimes(2));
  expect(toggle?.disabled).toBe(false);
  expect(toggle?.getAttribute("aria-checked")).toBe("true");
});
