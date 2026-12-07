import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebRtcEnv } from "./live-peer";
import { createWebRtcPeerFactory, LIVE_MIC_CONSTRAINTS } from "./live-peer";

/** Records what the peer asked the browser for, in order, and answers instantly. */
function fakeBrowser() {
  const calls: string[] = [];
  const track = { enabled: true, stop: vi.fn() };
  const stream = {
    getAudioTracks: () => [track],
    getTracks: () => [track],
  } as unknown as MediaStream;
  const connection = Object.assign(new EventTarget(), {
    connectionState: "connected" as RTCPeerConnectionState,
    iceGatheringState: "complete" as RTCIceGatheringState,
    localDescription: { sdp: "v=0 offer" },
    addTrack: vi.fn(() => calls.push("addTrack")),
    createDataChannel: vi.fn((label: string) => calls.push(`channel:${label}`)),
    createOffer: vi.fn(async () => {
      calls.push("createOffer");
      return { type: "offer" as const, sdp: "v=0 offer" };
    }),
    setLocalDescription: vi.fn(async () => undefined),
    setRemoteDescription: vi.fn(async () => undefined),
    close: vi.fn(),
    ontrack: null,
  });
  const getUserMedia = vi.fn(async (_constraints: MediaStreamConstraints) => stream);
  const env: WebRtcEnv = {
    newConnection: () => connection as unknown as RTCPeerConnection,
    getUserMedia,
    newAudio: () => ({ muted: false, autoplay: false, srcObject: null }) as HTMLAudioElement,
    newAudioContext: () => null,
  };
  return { env, connection, track, getUserMedia, calls };
}

describe("live call media", () => {
  it("asks for audio only, which is all the desktop app grants", () => {
    expect(LIVE_MIC_CONSTRAINTS.video).toBe(false);
    expect(LIVE_MIC_CONSTRAINTS.audio).toEqual({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    });
    expect(Object.keys(LIVE_MIC_CONSTRAINTS)).toEqual(["audio", "video"]);
  });

  it("opens the microphone with those constraints and keeps it shut until told", async () => {
    const browser = fakeBrowser();
    const exchange = vi.fn(async () => "v=0 answer");
    const peer = await createWebRtcPeerFactory(browser.env).open({
      exchange,
      signal: new AbortController().signal,
    });
    expect(browser.getUserMedia).toHaveBeenCalledWith(LIVE_MIC_CONSTRAINTS);
    expect(browser.track.enabled).toBe(false);
    peer.setMicEnabled(true);
    expect(browser.track.enabled).toBe(true);
  });

  it("creates the data channel the server named before it makes the offer", async () => {
    const browser = fakeBrowser();
    await createWebRtcPeerFactory(browser.env).open({
      exchange: async () => "v=0 answer",
      signal: new AbortController().signal,
      dataChannelLabel: "example-events",
    });
    expect(browser.calls).toEqual(["addTrack", "channel:example-events", "createOffer"]);
    expect(browser.connection.setRemoteDescription).toHaveBeenCalledWith({
      type: "answer",
      sdp: "v=0 answer",
    });
  });

  it("falls back to the default data channel label", async () => {
    const browser = fakeBrowser();
    await createWebRtcPeerFactory(browser.env).open({
      exchange: async () => "v=0 answer",
      signal: new AbortController().signal,
    });
    expect(browser.connection.createDataChannel).toHaveBeenCalledWith("events");
  });

  it("releases the microphone when the exchange fails", async () => {
    const browser = fakeBrowser();
    await expect(
      createWebRtcPeerFactory(browser.env).open({
        exchange: async () => {
          throw new Error("refused");
        },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("refused");
    expect(browser.track.stop).toHaveBeenCalled();
    expect(browser.connection.close).toHaveBeenCalled();
  });
});

describe("a lost live connection", () => {
  async function opened() {
    const browser = fakeBrowser();
    const peer = await createWebRtcPeerFactory(browser.env).open({
      exchange: async () => "v=0 answer",
      signal: new AbortController().signal,
    });
    const lost = vi.fn();
    peer.onLost(lost);
    const change = (state: RTCPeerConnectionState) => {
      Object.assign(browser.connection, { connectionState: state });
      browser.connection.dispatchEvent(new Event("connectionstatechange"));
    };
    return { lost, change };
  }

  afterEach(() => vi.useRealTimers());

  it("is reported at once when the connection fails", async () => {
    const { lost, change } = await opened();
    change("failed");
    expect(lost).toHaveBeenCalledOnce();
  });

  it("is reported only after a disconnect outlasts the grace period", async () => {
    vi.useFakeTimers();
    const { lost, change } = await opened();
    change("disconnected");
    await vi.advanceTimersByTimeAsync(4_900);
    expect(lost).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(lost).toHaveBeenCalledOnce();
  });

  it("is not reported when a disconnect recovers by itself", async () => {
    vi.useFakeTimers();
    const { lost, change } = await opened();
    change("disconnected");
    await vi.advanceTimersByTimeAsync(3_000);
    change("connected");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(lost).not.toHaveBeenCalled();
  });
});
