import type { VoiceStatus } from "@rakazo/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { liveCallAvailable, liveCallStart } from "./live-availability";

const base: VoiceStatus = {
  configured: true,
  ready: true,
  transcribe: true,
  provider: "example",
  voiceId: "voice-1",
};
const live = (patch: Partial<NonNullable<VoiceStatus["live"]>> = {}): VoiceStatus => ({
  ...base,
  live: {
    available: true,
    funding: "operator",
    optedIn: true,
    transports: ["webrtc"],
    label: "Example live",
    ...patch,
  },
});

function browser(supported: { peer?: boolean; microphone?: boolean }) {
  if (supported.peer !== false) vi.stubGlobal("RTCPeerConnection", class {});
  else vi.stubGlobal("RTCPeerConnection", undefined);
  vi.stubGlobal("navigator", {
    mediaDevices: supported.microphone === false ? {} : { getUserMedia: vi.fn() },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("liveCallAvailable", () => {
  it("is on only when the server offers webrtc and the browser can run it", () => {
    browser({});
    expect(liveCallAvailable(live())).toBe(true);
    expect(liveCallAvailable(live({ transports: ["websocket"] }))).toBe(false);
    expect(liveCallAvailable(live({ transports: ["websocket", "webrtc"] }))).toBe(true);
  });

  it.each([
    ["an older server without live", base],
    ["null status", null],
    ["not available", live({ available: false })],
  ])("is off for %s", (_name, status) => {
    browser({});
    expect(liveCallAvailable(status)).toBe(false);
  });

  it("follows the server's opt-in answer for a user-funded key", () => {
    browser({});
    expect(liveCallAvailable(live({ funding: "user", optedIn: true }))).toBe(true);
    // The server reports a key that is not opted in as unavailable.
    expect(liveCallAvailable(live({ funding: "user", optedIn: false, available: false }))).toBe(
      false,
    );
  });

  it.each([
    ["peer connections", { peer: false }],
    ["microphone capture", { microphone: false }],
  ])("is off without %s", (_name, supported) => {
    browser(supported);
    expect(liveCallAvailable(live())).toBe(false);
  });
});

describe("liveCallStart", () => {
  it("carries the data channel label the server named", () => {
    browser({});
    expect(liveCallStart(live({ dataChannelLabel: "example-events" }))).toEqual({
      dataChannelLabel: "example-events",
    });
  });

  it("is undefined when live is not available", () => {
    browser({});
    expect(liveCallStart(base)).toBeUndefined();
  });
});
