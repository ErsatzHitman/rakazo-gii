import type { LiveClientEvent } from "@rakazo/contracts";
import { deferred, flush } from "@rakazo/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readCallLevels } from "./call-levels";
import { connectLiveCall } from "./live-call";
import {
  approvalThread,
  FakeLivePeerFactory,
  fakeLiveHost,
  fakeLiveRpc,
  idleThread,
  secretThread,
  workingThread,
} from "./live-call.test-support";

// The macro compiles away in the app build; tests run the source, so tag the template as-is.
vi.mock("@lingui/core/macro", () => ({
  t: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
}));
vi.mock("../../query/rpc.js", () => ({ createSpaceRpc: vi.fn() }));

const ready: LiveClientEvent = { type: "ready" };

function setup() {
  const peers = new FakeLivePeerFactory();
  const server = fakeLiveRpc();
  const consent = vi.fn(async () => undefined);
  const kit = fakeLiveHost();
  const controller = new AbortController();
  const connect = () =>
    connectLiveCall(
      kit.host,
      {
        botId: "bot-1",
        callId: "call-1",
        spaceId: "space-1",
        dataChannelLabel: "events",
        signal: controller.signal,
      },
      { peers, rpc: server.rpc, consent },
    );
  /** Connects and delivers the server's ready signal. */
  const connected = async () => {
    const connecting = connect();
    await vi.waitFor(() => expect(server.streams).toHaveLength(1));
    server.streams[0]?.push(ready);
    return connecting;
  };
  return { peers, server, consent, kit, controller, connect, connected };
}

/** Lets the events pushed so far reach the card. */
const settle = () => flush();

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("connecting a live call", () => {
  it("asks for consent first, then starts with webrtc and nothing else from the client", async () => {
    const { server, consent, peers, connected } = setup();
    await connected();

    expect(consent).toHaveBeenCalledWith("space-1", expect.any(AbortSignal));
    expect(consent.mock.invocationCallOrder[0]).toBeLessThan(
      server.start.mock.invocationCallOrder[0] ?? 0,
    );
    expect(server.start).toHaveBeenCalledOnce();
    expect(server.start.mock.calls[0]?.[0]).toEqual({
      botId: "bot-1",
      callId: "call-1",
      transports: ["webrtc"],
      offerSdp: "v=0 offer 1",
    });
    expect(peers.opens[0]?.dataChannelLabel).toBe("events");
    expect(server.events).toHaveBeenCalledWith({ sessionId: "session-1" }, expect.anything());
  });

  it("resolves only once connected and ready, and keeps the microphone shut until open", async () => {
    const { server, peers, connect } = setup();
    let resolved = false;
    const connecting = connect().then((handle) => {
      resolved = true;
      return handle;
    });
    await vi.waitFor(() => expect(server.streams).toHaveLength(1));
    await settle();
    expect(peers.peers).toHaveLength(1);
    expect(resolved).toBe(false);

    server.streams[0]?.push(ready);
    const handle = await connecting;
    expect(handle.sessionId).toBe("session-1");
    expect(peers.peers[0]?.micHistory).toEqual([]);
    expect(peers.peers[0]?.playback).toBe(false);

    handle.open(false);
    expect(peers.peers[0]?.micEnabled).toBe(true);
    expect(peers.peers[0]?.playback).toBe(true);
  });

  it("opens muted when the caller muted while it was connecting", async () => {
    const { peers, connected } = setup();
    const handle = await connected();
    handle.open(true);
    expect(peers.peers[0]?.micEnabled).toBe(false);
  });

  it("hands the card the peer's levels while it is open and clears them on close", async () => {
    const { peers, connected } = setup();
    const handle = await connected();
    handle.open(false);
    const peer = peers.peers[0];
    if (peer) peer.level = { input: 0.2, output: 0.6 };
    expect(readCallLevels()).toEqual({ input: 0.2, output: 0.6 });
    handle.close();
    expect(readCallLevels()).toEqual({ input: 0, output: 0 });
    expect(peer?.closed).toBe(true);
  });
});

describe("the microphone gate", () => {
  it("combines mute and a secret hold as separate inputs", async () => {
    const { peers, connected } = setup();
    const handle = await connected();
    const peer = peers.peers[0];
    handle.open(false);
    expect(peer?.micEnabled).toBe(true);

    handle.onThread(secretThread);
    expect(peer?.micEnabled).toBe(false);
    // Unmuting while the code is asked for does not open the microphone.
    handle.setMuted(true);
    handle.setMuted(false);
    expect(peer?.micEnabled).toBe(false);

    handle.setMuted(true);
    handle.onThread(idleThread);
    expect(peer?.micEnabled).toBe(false);
    handle.setMuted(false);
    expect(peer?.micEnabled).toBe(true);
  });
});

describe("what the card shows", () => {
  it("follows the events for phase, captions and exchanges", async () => {
    const { server, kit, connected } = setup();
    const handle = await connected();
    handle.open(false);
    const stream = server.streams[0];
    stream?.push({ type: "speaking", who: "assistant", speaking: true });
    stream?.push({
      type: "caption",
      role: "assistant",
      itemId: "a1",
      text: "Hello there",
      final: false,
    });
    await settle();
    expect(kit.shown()).toMatchObject({ phase: "speaking", caption: "Hello there" });

    // The caller's final arrives late, while the assistant is still the one talking.
    stream?.push({ type: "caption", role: "user", itemId: "u1", text: "Hi", final: true });
    await settle();
    expect(kit.shown()).toMatchObject({
      phase: "speaking",
      caption: "Hello there",
      heard: "Hi",
      exchanges: [{ role: "user", text: "Hi" }],
    });

    stream?.push({ type: "speaking", who: "assistant", speaking: false });
    await settle();
    expect(kit.shown().phase).toBe("listening");
  });

  it("shows what the bot is working on and the asks that must be answered on screen", async () => {
    const { kit, connected } = setup();
    const handle = await connected();
    handle.open(false);

    handle.onThread(workingThread);
    expect(kit.shown()).toMatchObject({ phase: "thinking", work: "working" });

    handle.onThread(approvalThread);
    expect(kit.shown()).toMatchObject({
      work: "awaiting",
      caption: "Approve or deny it on screen.",
    });

    handle.onThread(secretThread);
    expect(kit.shown()).toMatchObject({
      caption: "Hang up, then enter the code on screen.",
      heard: "",
    });

    handle.onThread(idleThread);
    expect(kit.shown()).toMatchObject({ phase: "listening", work: "idle", caption: "" });
  });

  it("shows nothing until the call picks up", async () => {
    const { server, kit, connected } = setup();
    await connected();
    server.streams[0]?.push({
      type: "caption",
      role: "assistant",
      itemId: "a1",
      text: "Hi",
      final: false,
    });
    await settle();
    expect(kit.patches).toEqual([]);
  });
});

describe("a dropped call", () => {
  it("resumes once with the session it lost after a retryable end", async () => {
    const { server, peers, kit, connected } = setup();
    const handle = await connected();
    handle.open(false);

    server.streams[0]?.push({ type: "ended", reason: "provider_closed" });
    await vi.waitFor(() => expect(server.start).toHaveBeenCalledTimes(2));
    expect(server.start.mock.calls[1]?.[0]).toMatchObject({ resumeOf: "session-1" });
    expect(kit.patches).toContainEqual({ live: "connecting" });
    expect(peers.peers[0]?.closed).toBe(true);

    await vi.waitFor(() => expect(server.streams).toHaveLength(2));
    server.streams[1]?.push(ready);
    await vi.waitFor(() => expect(kit.patches).toContainEqual({ live: "live" }));
    expect(handle.sessionId).toBe("session-2");
    // The new connection takes the gate and playback the call already had.
    expect(peers.peers[1]?.micEnabled).toBe(true);
    expect(peers.peers[1]?.playback).toBe(true);
    expect(kit.host.failed).not.toHaveBeenCalled();
  });

  it("resumes when the connection is lost and the server says nothing within a second", async () => {
    vi.useFakeTimers();
    const { server, peers, connected } = setup();
    const handle = await connected();
    handle.open(false);

    peers.peers[0]?.drop();
    await vi.advanceTimersByTimeAsync(900);
    expect(server.start).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(200);
    expect(server.start).toHaveBeenCalledTimes(2);
    expect(server.start.mock.calls[1]?.[0]).toMatchObject({ resumeOf: "session-1" });
  });

  it("takes the server's word when it explains a lost connection", async () => {
    vi.useFakeTimers();
    const { server, peers, kit, connected } = setup();
    const handle = await connected();
    handle.open(false);

    peers.peers[0]?.drop();
    server.streams[0]?.push({ type: "ended", reason: "idle" });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(kit.host.ended).toHaveBeenCalledExactlyOnceWith("idle");
    expect(server.start).toHaveBeenCalledOnce();
  });

  it("does not resume when another session took over", async () => {
    const { server, kit, connected } = setup();
    const handle = await connected();
    handle.open(false);

    server.streams[0]?.push({ type: "ended", reason: "superseded" });
    await vi.waitFor(() => expect(kit.host.ended).toHaveBeenCalledWith("superseded"));
    expect(server.start).toHaveBeenCalledOnce();
    expect(kit.host.failed).not.toHaveBeenCalled();
  });

  it("does not resume after the bot's farewell", async () => {
    const { server, kit, connected } = setup();
    const handle = await connected();
    handle.open(false);
    handle.expectFarewell();

    server.streams[0]?.push({ type: "ended", reason: "provider_closed" });
    await vi.waitFor(() => expect(kit.host.ended).toHaveBeenCalledWith("provider_closed"));
    expect(server.start).toHaveBeenCalledOnce();
  });

  it("continues the call turn-based after a second loss, once", async () => {
    const { server, peers, kit, connected } = setup();
    const handle = await connected();
    handle.open(false);
    server.streams[0]?.push({ type: "ended", reason: "provider_error" });
    await vi.waitFor(() => expect(server.streams).toHaveLength(2));
    server.streams[1]?.push(ready);
    await vi.waitFor(() => expect(kit.patches).toContainEqual({ live: "live" }));

    server.streams[1]?.push({ type: "ended", reason: "provider_closed" });
    server.streams[1]?.push({ type: "ended", reason: "provider_closed" });
    await vi.waitFor(() => expect(kit.host.failed).toHaveBeenCalledOnce());
    await settle();
    expect(kit.host.failed).toHaveBeenCalledOnce();
    expect(kit.host.ended).not.toHaveBeenCalled();
    expect(server.start).toHaveBeenCalledTimes(2);
    expect(peers.peers[1]?.closed).toBe(true);
  });

  it("continues turn-based when the resume cannot start", async () => {
    const { server, kit, connected } = setup();
    const handle = await connected();
    handle.open(false);
    server.start.mockRejectedValueOnce(new Error("offline"));

    server.streams[0]?.push({ type: "ended", reason: "server_shutdown" });
    await vi.waitFor(() => expect(kit.host.failed).toHaveBeenCalledOnce());
    expect(kit.host.ended).not.toHaveBeenCalled();
  });
});

describe("a live call that cannot start", () => {
  it("reports a refused start as failed, never as ended", async () => {
    const { server, kit, peers, connect } = setup();
    server.start.mockRejectedValueOnce(new Error("rate limited"));

    await expect(connect()).rejects.toThrow("rate limited");
    expect(kit.host.failed).toHaveBeenCalledOnce();
    expect(kit.host.ended).not.toHaveBeenCalled();
    expect(peers.opens).toHaveLength(1);
  });

  it("reports an unavailable answer as failed", async () => {
    const { server, kit, connect } = setup();
    server.start.mockResolvedValueOnce({ available: false, reason: "off" } as never);

    await expect(connect()).rejects.toThrow();
    expect(kit.host.failed).toHaveBeenCalledOnce();
    expect(kit.host.ended).not.toHaveBeenCalled();
  });

  it("reports a declined consent as failed before touching the microphone", async () => {
    const { peers, consent, kit, connect } = setup();
    consent.mockRejectedValueOnce(new Error("not allowed"));

    await expect(connect()).rejects.toThrow("not allowed");
    expect(kit.host.failed).toHaveBeenCalledOnce();
    expect(peers.opens).toEqual([]);
  });

  it("reports a session that ends before it is ready as failed and closes its peer", async () => {
    const { server, peers, kit, connect } = setup();
    const connecting = connect();
    const rejected = expect(connecting).rejects.toThrow("before it was ready");
    await vi.waitFor(() => expect(server.streams).toHaveLength(1));
    server.streams[0]?.push({ type: "ended", reason: "provider_error" });
    await rejected;
    expect(kit.host.failed).toHaveBeenCalledOnce();
    expect(peers.peers[0]?.closed).toBe(true);
  });
});

describe("a session that will not carry the call", () => {
  it("is closed on the server without hanging the call up when the media path fails", async () => {
    const { server, peers, kit, connect } = setup();
    peers.failAfterExchange = new Error("did not connect");

    await expect(connect()).rejects.toThrow("did not connect");
    expect(kit.host.failed).toHaveBeenCalledOnce();
    expect(server.end).toHaveBeenCalledExactlyOnceWith({
      botId: "bot-1",
      callId: "call-1",
      sessionId: "session-1",
      abandon: true,
    });
  });

  it("is closed the same way when the resumed session is lost again", async () => {
    const { server, kit, connected } = setup();
    const handle = await connected();
    handle.open(false);
    server.streams[0]?.push({ type: "ended", reason: "provider_error" });
    await vi.waitFor(() => expect(server.streams).toHaveLength(2));
    server.streams[1]?.push(ready);
    await vi.waitFor(() => expect(kit.patches).toContainEqual({ live: "live" }));

    server.streams[1]?.push({ type: "ended", reason: "provider_closed" });
    await vi.waitFor(() => expect(kit.host.failed).toHaveBeenCalledOnce());
    expect(server.end).toHaveBeenCalledExactlyOnceWith({
      botId: "bot-1",
      callId: "call-1",
      sessionId: "session-2",
      abandon: true,
    });
  });
});

describe("a call that is over while it connects", () => {
  it("ignores late results once the call is not current, and closes the peer", async () => {
    const { server, peers, kit, connect } = setup();
    const opening = deferred();
    peers.gate = opening;
    const connecting = connect();
    const rejected = expect(connecting).rejects.toThrow();
    await settle();

    kit.expire();
    opening.resolve();
    await rejected;
    expect(peers.peers[0]?.closed).toBe(true);
    expect(kit.host.failed).not.toHaveBeenCalled();
    expect(kit.host.ended).not.toHaveBeenCalled();
    expect(kit.patches).toEqual([]);
    // The session had started, so it is ended rather than left running.
    expect(server.end).toHaveBeenCalledWith({
      botId: "bot-1",
      callId: "call-1",
      sessionId: "session-1",
    });
  });

  it("ends the session when the call is hung up after the server started it", async () => {
    const { server, peers, kit, controller, connect } = setup();
    const connecting = connect();
    const rejected = expect(connecting).rejects.toThrow();
    await vi.waitFor(() => expect(server.streams).toHaveLength(1));

    controller.abort();
    await rejected;
    expect(server.end).toHaveBeenCalledExactlyOnceWith({
      botId: "bot-1",
      callId: "call-1",
      sessionId: "session-1",
    });
    expect(peers.peers[0]?.closed).toBe(true);
    expect(kit.host.failed).not.toHaveBeenCalled();
  });

  it("does not end a session that never started", async () => {
    const { server, controller, peers, connect } = setup();
    peers.gate = deferred();
    const rejected = expect(connect()).rejects.toThrow();
    await settle();
    controller.abort();
    peers.gate.resolve();
    await rejected;
    expect(server.end).not.toHaveBeenCalled();
  });
});
