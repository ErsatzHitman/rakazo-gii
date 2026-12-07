import { LIVE_RELAY_PROTOCOL } from "@rakazo/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeWebSocket } from "./fake-live-relay.test-support";
import type { RelayHandlers } from "./live-relay";
import { connectRelay, RELAY_PING_INTERVAL_MS, RELAY_SILENCE_DEADLINE_MS } from "./live-relay";

vi.mock("../../api/server-headers", () => ({
  serverHeadersForUrl: (url: string, apiBase: string) =>
    new URL(url).origin === new URL(apiBase).origin ? { "x-proxy-key": "fake-key" } : {},
}));

const apiBase = "https://api.example.test";

function handlers(): RelayHandlers & { audio: Array<[number, Uint8Array]> } {
  const audio: Array<[number, Uint8Array]> = [];
  return {
    audio,
    onEvent: vi.fn(),
    onFlush: vi.fn(),
    onAudio: (generation, pcm) => void audio.push([generation, pcm]),
    onClose: vi.fn(),
  };
}

function open(signal = new AbortController().signal, relay = handlers()) {
  const connection = connectRelay(
    { path: "/api/voice/live/relay", ticket: "fake-ticket", apiBase, signal },
    relay,
  );
  const socket = FakeWebSocket.instances.at(-1)!;
  return { connection, socket, relay };
}

describe("live relay client", () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeWebSocket);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("carries the ticket in the subprotocol list and sends no hello", () => {
    const { socket } = open();
    socket.open();
    expect(socket.url).toBe("wss://api.example.test/api/voice/live/relay");
    expect(socket.url).not.toContain("fake-ticket");
    expect(socket.protocols).toEqual([LIVE_RELAY_PROTOCOL, "fake-ticket"]);
    expect(socket.options.headers).toEqual({ origin: "rakazo://", "x-proxy-key": "fake-key" });
    expect(socket.binaryType).toBe("arraybuffer");
    expect(socket.sent).toEqual([]);
  });

  it("sends microphone audio as raw PCM and drops frames the server would refuse", () => {
    const { connection, socket } = open();
    socket.open();
    const pcm = new Uint8Array(960).fill(7);
    connection.sendMic(pcm);
    connection.sendMic(new Uint8Array(3));
    connection.sendMic(new Uint8Array(0));
    connection.sendMic(new Uint8Array(16 * 1024 + 2));
    expect(socket.binaryFrames()).toEqual([pcm]);
  });

  it("decodes server audio with its generation and validates text frames", () => {
    const { socket, relay } = open();
    socket.open();
    socket.receiveAudio(4, new Uint8Array([1, 0, 2, 0]));
    socket.receiveAudio(5, new Uint8Array());
    expect(relay.audio).toEqual([[4, new Uint8Array([1, 0, 2, 0])]]);

    socket.receiveFrame({ type: "event", event: { type: "ready" } });
    socket.receiveFrame({ type: "flush", generation: 6, itemId: "item-1" });
    socket.receiveFrame({ type: "pong" });
    socket.receiveText("not json");
    socket.receiveText(JSON.stringify({ type: "hello" }));
    socket.receiveText(JSON.stringify({ type: "event", event: { type: "nope" } }));
    socket.receiveText(`{"type":"event","padding":"${"x".repeat(5000)}"}`);
    expect(relay.onEvent).toHaveBeenCalledTimes(1);
    expect(relay.onEvent).toHaveBeenCalledWith({ type: "ready" });
    expect(relay.onFlush).toHaveBeenCalledWith({ generation: 6, itemId: "item-1" });
  });

  it("sends control frames, holding a mute asked before the socket opened", () => {
    const { connection, socket } = open();
    connection.mute(true);
    socket.open();
    connection.playbackReport(3, 1234.6);
    connection.mute(false);
    expect(socket.textFrames()).toEqual([
      { type: "mute", muted: true },
      { type: "playback", generation: 3, playedMs: 1235 },
      { type: "mute", muted: false },
    ]);
  });

  it("refuses a path that leaves the app's own server before any socket exists", () => {
    for (const path of ["//evil.example.test/relay", "https://evil.example.test/relay"]) {
      expect(() =>
        connectRelay(
          { path, ticket: "fake-ticket", apiBase, signal: new AbortController().signal },
          handlers(),
        ),
      ).toThrow("not on this server");
    }
    expect(FakeWebSocket.instances).toEqual([]);
  });

  it("says bye on close and reports nothing afterwards, but reports a drop it did not ask for", () => {
    const first = open();
    first.socket.open();
    first.connection.close();
    first.socket.drop();
    expect(first.socket.textFrames()).toEqual([{ type: "bye" }]);
    expect(first.socket.closeCode).toBe(1000);
    expect(first.relay.onClose).not.toHaveBeenCalled();

    const second = open();
    second.socket.open();
    second.socket.drop();
    expect(second.relay.onClose).toHaveBeenCalledWith("closed");
  });

  it("closes silently when the call aborts", () => {
    const controller = new AbortController();
    const { socket, relay } = open(controller.signal);
    socket.open();
    controller.abort();
    expect(socket.closeCode).toBe(1000);
    expect(relay.onClose).not.toHaveBeenCalled();
  });

  it("pings every 15 seconds and gives up after 30 seconds of silence", async () => {
    vi.useFakeTimers();
    const { socket, relay } = open();
    socket.open();
    await vi.advanceTimersByTimeAsync(RELAY_PING_INTERVAL_MS);
    expect(socket.textFrames()).toEqual([{ type: "ping" }]);
    socket.receiveFrame({ type: "pong" });
    await vi.advanceTimersByTimeAsync(RELAY_PING_INTERVAL_MS);
    expect(socket.textFrames()).toEqual([{ type: "ping" }, { type: "ping" }]);
    expect(relay.onClose).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(RELAY_SILENCE_DEADLINE_MS - RELAY_PING_INTERVAL_MS);
    expect(relay.onClose).toHaveBeenCalledWith("silence");
    expect(socket.closeCode).toBe(1000);
  });
});
