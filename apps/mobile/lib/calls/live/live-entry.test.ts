import type { VoiceStatus } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import { rpc } from "../../api/api";
import { ensureLiveVoiceConsent } from "../../voice/voice";
import type { LiveCallHost } from "../call-session";
import type { VoiceCallPlan } from "../voice-call-entry";
import { fakeVoiceStream } from "./fake-live-relay.test-support";
import { LiveUnavailable } from "./live-driver";
import { liveCallOffer, liveStarterFor } from "./live-entry";
import { wrapVoiceStream } from "./voice-stream";

vi.mock("expo-audio", () => ({
  AudioModule: { requestRecordingPermissionsAsync: vi.fn(async () => ({ granted: true })) },
}));
vi.mock("expo-modules-core", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("../../api/server-headers", () => ({ serverHeadersForUrl: () => ({}) }));
vi.mock("../../api/session", () => ({ currentSessionGeneration: () => 1 }));
vi.mock("../../api/api", () => ({
  rpc: vi.fn(),
  captureApiRequestContext: vi.fn(),
  currentApiBase: () => "https://api.example.test",
}));
vi.mock("../../i18n/i18n", () => ({
  getActiveUiLocale: () => "en",
  deviceLanguage: async () => "en-US",
}));
vi.mock("../../voice/voice", () => ({ ensureLiveVoiceConsent: vi.fn(async () => undefined) }));

const live = (over: Partial<NonNullable<VoiceStatus["live"]>> = {}): VoiceStatus["live"] => ({
  available: true,
  funding: "operator",
  optedIn: true,
  transports: ["websocket"],
  label: "Live",
  ...over,
});
const provider: VoiceCallPlan = { kind: "provider", transcribe: true };
const { stream } = fakeVoiceStream();

describe("live call offer", () => {
  it.each([
    [
      "a provider plan with websocket live and the module",
      provider,
      { live: live() },
      stream,
      true,
    ],
    ["a device voice plan", { kind: "device", transcribe: false }, { live: live() }, stream, false],
    ["a settings plan", { kind: "settings" }, { live: live() }, stream, false],
    ["live unavailable", provider, { live: live({ available: false }) }, stream, false],
    ["no live status", provider, {}, stream, false],
    ["webrtc only", provider, { live: live({ transports: ["webrtc"] }) }, stream, false],
    ["no audio module", provider, { live: live() }, null, false],
  ] as const)("is %s", (_name, plan, status, port, offered) => {
    expect(liveCallOffer(status, plan, port)).toEqual(offered ? { stream } : null);
  });

  it("offers nothing without a status read", () => {
    expect(liveCallOffer(undefined, provider, stream)).toBeNull();
  });
});

describe("voice stream module detection", () => {
  const native = (capabilities: unknown) => ({
    getCapabilities: () =>
      capabilities as { apiVersion: number; echoCancellation: boolean; sampleRate: number },
    start: vi.fn(),
    stop: vi.fn(),
    setMicMuted: vi.fn(),
    enqueuePlayback: vi.fn(),
    flush: vi.fn(() => 0),
    addListener: vi.fn(() => ({ remove: vi.fn() })),
  });

  it("is absent when the module is missing, speaks another version or fails to answer", () => {
    expect(wrapVoiceStream(null)).toBeNull();
    expect(
      wrapVoiceStream(native({ apiVersion: 2, echoCancellation: true, sampleRate: 24_000 })),
    ).toBeNull();
    expect(
      wrapVoiceStream(native({ apiVersion: 1, echoCancellation: true, sampleRate: 16_000 })),
    ).toBeNull();
    const broken = native(undefined);
    broken.getCapabilities = () => {
      throw new Error("not linked");
    };
    expect(wrapVoiceStream(broken)).toBeNull();
  });

  it("passes bytes across the bridge as base64 both ways", () => {
    const module = native({ apiVersion: 1, echoCancellation: true, sampleRate: 24_000 });
    const port = wrapVoiceStream(module);
    port?.enqueuePlayback(new Uint8Array([1, 0, 2, 0]), 3);
    expect(module.enqueuePlayback).toHaveBeenCalledWith("AQACAA==", 3);

    const heard = vi.fn();
    port?.on("onMicPcm", heard);
    const listener = module.addListener.mock.calls[0] as unknown as [
      string,
      (payload: { pcm: string; seq: number }) => void,
    ];
    expect(listener[0]).toBe("onMicPcm");
    listener[1]({ pcm: "AQACAA==", seq: 9 });
    expect(heard).toHaveBeenCalledWith({ pcm: new Uint8Array([1, 0, 2, 0]), seq: 9 });
  });
});

describe("live starter", () => {
  it("asks consent and starts the session with the call's own request context", async () => {
    const requestContext = {
      apiBase: "https://api.example.test",
      headers: {},
      sessionGeneration: 1,
    };
    vi.mocked(rpc).mockResolvedValue({ available: false, reason: "off" } as never);
    const host: LiveCallHost = {
      callId: "call-1",
      botId: "bot-1",
      signal: new AbortController().signal,
      patch: vi.fn(),
      thread: () => null,
      ended: vi.fn(),
      hangUp: vi.fn(),
      failed: vi.fn(),
    };
    const start = liveStarterFor({ stream }, { autoLanguage: false, requestContext, session: 1 });
    await expect(start(host)).rejects.toBeInstanceOf(LiveUnavailable);
    expect(ensureLiveVoiceConsent).toHaveBeenCalledWith(requestContext);
    expect(rpc).toHaveBeenCalledWith(
      "voice/live/start",
      { botId: "bot-1", callId: "call-1", transports: ["websocket"], language: "en-US" },
      { requestContext },
    );
  });
});
