import type { RelayPort } from "@rakazo/adapter-kit";
import {
  LIVE_RELAY_PATH,
  LIVE_RELAY_PROTOCOL,
  MAX_LIVE_AUDIO_FRAME_BYTES,
  MAX_LIVE_TEXT_FRAME_BYTES,
} from "@rakazo/contracts";
import { deferred, flush } from "@rakazo/core/test-async";
import { createLogger, createTestSink, installLogger } from "@rakazo/logging";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FakeRelay } from "./fake-relay.test-support.js";
import {
  connectFakeClient,
  FakeRelaySocket,
  ManualRelayClock,
  refusedUpgrade,
  startFakeRelay,
} from "./fake-relay.test-support.js";
import {
  createRelayPort,
  RELAY_CLIENT_HIGH_WATER_BYTES,
  RELAY_MAX_MISSED_PINGS,
  RELAY_PING_INTERVAL_MS,
  RELAY_SLOW_CLIENT_MS,
  relayTicketFrom,
} from "./live-relay.js";

const relays: FakeRelay[] = [];
async function relay(options: Parameters<typeof startFakeRelay<string>>[0] = {}) {
  const started = await startFakeRelay<string>(options);
  relays.push(started);
  return started;
}
afterEach(async () => {
  await Promise.all(relays.splice(0).map((started) => started.close()));
});

const pcm = (bytes: number) => new Uint8Array(bytes).fill(7);

describe("relay upgrade checks", () => {
  it("refuses a ticket in the query string before it is ever redeemed", async () => {
    const { redeemed, port } = await relay();
    const refused = await refusedUpgrade(
      { port },
      { path: `${LIVE_RELAY_PATH}?ticket=fake-ticket`, protocols: [] },
    );
    expect(refused.status).toBe(404);
    expect(refused.body).toBe("");
    expect(redeemed).toEqual([]);
  });

  it("refuses any other path", async () => {
    const { redeemed, port } = await relay();
    expect((await refusedUpgrade({ port }, { path: `${LIVE_RELAY_PATH}/x` })).status).toBe(404);
    expect((await refusedUpgrade({ port }, { path: "/api/devices/connect" })).status).toBe(404);
    expect(redeemed).toEqual([]);
  });

  it("refuses a foreign Origin and lets a trusted one and a native client through", async () => {
    const started = await relay();
    expect((await refusedUpgrade(started, { origin: "https://evil.example" })).status).toBe(403);
    expect(started.redeemed).toEqual([]);
    const web = await connectFakeClient(started, { origin: "https://app.example.test" });
    const native = await connectFakeClient(started);
    expect(started.redeemed).toHaveLength(2);
    web.socket.close();
    native.socket.close();
  });

  it.each([
    ["no subprotocol", []],
    ["the protocol alone", [LIVE_RELAY_PROTOCOL]],
    ["a ticket alone", ["fake-ticket"]],
    ["two tickets", [LIVE_RELAY_PROTOCOL, "one", "two"]],
    ["a ticket over 1 KiB", [LIVE_RELAY_PROTOCOL, "t".repeat(1025)]],
  ])("refuses %s without redeeming", async (_name, protocols) => {
    const started = await relay();
    expect((await refusedUpgrade(started, { protocols })).status).toBe(400);
    expect(started.redeemed).toEqual([]);
  });

  it("answers 401 with no detail when the ticket is expired or already used", async () => {
    let uses = 0;
    const started = await relay({ redeem: async (ticket) => (uses++ === 0 ? ticket : null) });
    const first = await connectFakeClient(started, { ticket: "single-use-ticket" });
    const second = await refusedUpgrade(started, { ticket: "single-use-ticket" });
    expect(second).toEqual({ status: 401, body: "" });
    first.socket.close();
  });

  it("selects only the protocol name, never the ticket, and hands the ticket to redeem alone", async () => {
    const started = await relay();
    const client = await connectFakeClient(started, { ticket: "secret-ticket-value" });
    expect(client.protocol).toBe(LIVE_RELAY_PROTOCOL);
    expect(started.redeemed).toEqual(["secret-ticket-value"]);
    client.socket.close();
  });

  it("answers 503 and logs no ticket when redeeming fails", async () => {
    const sink = createTestSink();
    installLogger(createLogger({ service: "rakazo-api", sinks: [sink] }));
    const started = await relay({
      redeem: async () => {
        throw new Error("lookup failed for secret-ticket-value");
      },
    });
    const refused = await refusedUpgrade(started, { ticket: "secret-ticket-value" });
    expect(refused).toEqual({ status: 503, body: "" });
    expect(JSON.stringify(sink.events)).not.toContain("secret-ticket-value");
  });

  it("refuses new upgrades once the server is stopping", async () => {
    const started = await relay();
    started.abort();
    expect((await refusedUpgrade(started)).status).toBe(503);
    expect(started.redeemed).toEqual([]);
  });

  it("parses the ticket from the offer", () => {
    expect(relayTicketFrom(`${LIVE_RELAY_PROTOCOL}, abc.def-1`)).toBe("abc.def-1");
    expect(relayTicketFrom(`abc, ${LIVE_RELAY_PROTOCOL}`)).toBe("abc");
    expect(relayTicketFrom(undefined)).toBeUndefined();
    expect(relayTicketFrom([LIVE_RELAY_PROTOCOL])).toBeUndefined();
    expect(relayTicketFrom(`${LIVE_RELAY_PROTOCOL}, a/b`)).toBeUndefined();
    expect(relayTicketFrom(`${LIVE_RELAY_PROTOCOL}, ${LIVE_RELAY_PROTOCOL}`)).toBeUndefined();
  });
});

describe("relay frames over a real socket", () => {
  it("delivers microphone audio, mute and playback to the call and answers ping", async () => {
    const mic = vi.fn();
    const mute = vi.fn();
    const playback = vi.fn();
    const attached = deferred();
    const started = await relay({
      attach: async (_redeemed, port) => {
        port.onMic(mic);
        port.onMute(mute);
        port.onPlayback(playback);
        attached.resolve();
        await new Promise<void>((resolve) => port.onClose(resolve));
      },
    });
    const client = await connectFakeClient(started);
    await attached.promise;
    client.sendBinary(pcm(640));
    client.sendText({ type: "mute", muted: true });
    client.sendText({ type: "playback", generation: 2, playedMs: 480 });
    client.sendText({ type: "ping" });
    await vi.waitFor(() => expect(client.frames).toEqual([{ type: "pong" }]));
    expect(mic).toHaveBeenCalledWith(expect.objectContaining({ byteLength: 640 }));
    expect(mute).toHaveBeenCalledWith(true);
    expect(playback).toHaveBeenCalledWith(2, 480);
    client.socket.close();
  });

  it("sends events, audio and flushes to the client", async () => {
    const ready = deferred<RelayPort>();
    const started = await relay({
      attach: async (_redeemed, port) => {
        ready.resolve(port);
        await new Promise<void>((resolve) => port.onClose(resolve));
      },
    });
    const client = await connectFakeClient(started);
    const port = await ready.promise;
    port.emit({ type: "ready" });
    port.audio(pcm(960), 4);
    port.flush(5, "item-1");
    await vi.waitFor(() => expect(client.frames).toHaveLength(2));
    expect(client.frames).toEqual([
      { type: "event", event: { type: "ready" } },
      { type: "flush", generation: 5, itemId: "item-1" },
    ]);
    expect(client.audio).toEqual([{ generation: 4, pcm: pcm(960) }]);
    client.socket.close();
  });

  it("closes the socket on a goodbye and tells the call", async () => {
    const closed = vi.fn();
    const attached = deferred();
    const started = await relay({
      attach: async (_redeemed, port) => {
        port.onClose(closed);
        attached.resolve();
        await new Promise<void>((resolve) => port.onClose(resolve));
      },
    });
    const client = await connectFakeClient(started);
    await attached.promise;
    client.sendText({ type: "bye" });
    expect(await client.closed).toMatchObject({ code: 1000 });
    // The call is told once the server's own socket has closed, which can land after the client's.
    await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce());
  });

  it.each([
    ["a binary frame over 16 KiB", () => pcm(MAX_LIVE_AUDIO_FRAME_BYTES + 2), true],
    ["a binary frame of half a sample", () => pcm(3), true],
    [
      "a text frame over 4 KiB",
      () => JSON.stringify({ type: "ping", pad: "x".repeat(MAX_LIVE_TEXT_FRAME_BYTES) }),
      false,
    ],
    [
      "an unknown frame type",
      () => ({ type: "session.update", session: { instructions: "x" } }),
      false,
    ],
    [
      "a frame with an extra key",
      () => ({ type: "mute", muted: true, extra: "secret-text" }),
      false,
    ],
    ["a frame naming another session", () => ({ type: "ping", sessionId: "other" }), false],
    ["a frame naming another bot", () => ({ type: "mute", muted: false, botId: "other" }), false],
    ["text that is not JSON", () => "secret-text {", false],
  ])("closes 1008 on %s without echoing it", async (_name, make, binary) => {
    const started = await relay();
    const client = await connectFakeClient(started);
    const frame = make();
    if (binary) client.sendBinary(frame as Uint8Array);
    else client.sendText(frame);
    const { code, reason } = await client.closed;
    expect(code).toBe(1008);
    expect(reason).not.toContain("secret-text");
    expect(client.frames).toEqual([]);
  });

  it("closes a client sending far more than any microphone does", async () => {
    const clock = new ManualRelayClock();
    const started = await relay({ tuning: clock.tuning });
    const client = await connectFakeClient(started);
    for (let index = 0; index < 150; index += 1) client.sendBinary(pcm(640));
    expect(await client.closed).toMatchObject({ code: 1008, reason: "Too many frames" });
  });

  it("answers an attach failure with ended provider_error and closes 1011", async () => {
    const started = await relay({
      attach: async () => {
        throw new Error("the provider said secret-text");
      },
    });
    const client = await connectFakeClient(started);
    expect(await client.closed).toMatchObject({ code: 1011 });
    expect(client.frames).toEqual([
      { type: "event", event: { type: "ended", reason: "provider_error" } },
    ]);
  });

  it("closes the socket once the call has run to its end", async () => {
    const started = await relay({ attach: async () => undefined });
    const client = await connectFakeClient(started);
    expect(await client.closed).toMatchObject({ code: 1000 });
  });

  it("closes every socket when the server stops", async () => {
    const attached = deferred();
    const started = await relay({
      attach: async (_redeemed, port) => {
        attached.resolve();
        await new Promise<void>((resolve) => port.onClose(resolve));
      },
    });
    const client = await connectFakeClient(started);
    await attached.promise;
    started.abort();
    expect(await client.closed).toMatchObject({ code: 1001 });
  });
});

describe("relay port", () => {
  function port(socket = new FakeRelaySocket(), clock = new ManualRelayClock()) {
    return {
      port: createRelayPort(socket, clock.tuning as Required<typeof clock.tuning>),
      socket,
      clock,
    };
  }

  it("keeps a mute sent before the call was listening", () => {
    const { port: relayPort, socket } = port();
    socket.receiveText({ type: "mute", muted: true });
    const mute = vi.fn();
    relayPort.onMute(mute);
    expect(mute).toHaveBeenCalledWith(true);
  });

  it("drops microphone audio when nothing is listening yet, and never queues it", () => {
    const { port: relayPort, socket } = port();
    socket.receiveBinary(pcm(640));
    const mic = vi.fn();
    relayPort.onMic(mic);
    expect(mic).not.toHaveBeenCalled();
  });

  it("closes 1011 when a handler throws, without echoing it", () => {
    const { port: relayPort, socket } = port();
    relayPort.onMic(() => {
      throw new Error("secret-text");
    });
    socket.receiveBinary(pcm(640));
    expect(socket.closedWith).toEqual({ code: 1011, reason: "Unavailable" });
  });

  it("closes once and tells every listener once, however often it is closed", () => {
    const { port: relayPort, socket } = port();
    const first = vi.fn();
    const second = vi.fn();
    relayPort.onClose(first);
    relayPort.onClose(second);
    relayPort.close(1000, "Done");
    relayPort.close(1011, "Unavailable");
    socket.finish();
    socket.finish();
    expect(socket.closedWith).toEqual({ code: 1000, reason: "Done" });
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
    relayPort.emit({ type: "ready" });
    expect(socket.sent).toEqual([]);
  });

  it("keeps only the newest audio when the client falls behind, and drops flushed audio", () => {
    const { port: relayPort, socket } = port();
    socket.bufferedAmount = RELAY_CLIENT_HIGH_WATER_BYTES + 1;
    // 40 frames of 16 KiB is 640 KiB: more than the backlog keeps.
    for (let generation = 0; generation < 40; generation += 1)
      relayPort.audio(pcm(MAX_LIVE_AUDIO_FRAME_BYTES), generation);
    expect(socket.audio()).toEqual([]);
    expect(relayPort.bufferedAmount).toBeLessThanOrEqual(2 * RELAY_CLIENT_HIGH_WATER_BYTES + 1);
    socket.bufferedAmount = 0;
    relayPort.flush(38, "item");
    relayPort.audio(pcm(2), 38);
    const generations = socket.audio().map((chunk) => chunk.generation);
    expect(generations.every((generation) => generation >= 38)).toBe(true);
    expect(generations.at(-1)).toBe(38);
    expect(socket.frames()).toEqual([{ type: "flush", generation: 38, itemId: "item" }]);
  });

  it("closes 1013 once the client has stayed over the limit for five seconds", async () => {
    const { port: relayPort, socket, clock } = port();
    socket.bufferedAmount = RELAY_CLIENT_HIGH_WATER_BYTES + 1;
    relayPort.audio(pcm(640), 1);
    await clock.advance(RELAY_SLOW_CLIENT_MS - 1);
    relayPort.audio(pcm(640), 1);
    expect(socket.closedWith).toBeUndefined();
    await clock.advance(1);
    relayPort.audio(pcm(640), 1);
    expect(socket.closedWith).toEqual({ code: 1013, reason: "Too slow" });
  });

  it("forgives a client that drains below the limit in time", async () => {
    const { port: relayPort, socket, clock } = port();
    socket.bufferedAmount = RELAY_CLIENT_HIGH_WATER_BYTES + 1;
    relayPort.audio(pcm(640), 1);
    await clock.advance(RELAY_SLOW_CLIENT_MS - 1);
    socket.bufferedAmount = 0;
    relayPort.audio(pcm(640), 1);
    socket.bufferedAmount = RELAY_CLIENT_HIGH_WATER_BYTES + 1;
    await clock.advance(RELAY_SLOW_CLIENT_MS - 1);
    relayPort.audio(pcm(640), 1);
    expect(socket.closedWith).toBeUndefined();
  });

  it("pings on a schedule and terminates after two pings no answer comes to", async () => {
    const { socket, clock } = port();
    const missed = RELAY_MAX_MISSED_PINGS;
    for (let tick = 1; tick <= missed; tick += 1) {
      await clock.advance(RELAY_PING_INTERVAL_MS);
      expect(socket.pings).toHaveLength(tick);
    }
    expect(socket.terminated).toBe(false);
    await clock.advance(RELAY_PING_INTERVAL_MS);
    expect(socket.terminated).toBe(true);
  });

  it("stays alive while the client answers pings or sends anything", async () => {
    const { socket, clock } = port();
    for (let tick = 0; tick < 5; tick += 1) {
      await clock.advance(RELAY_PING_INTERVAL_MS);
      if (tick % 2) socket.emit("pong");
      else socket.receiveText({ type: "ping" });
    }
    expect(socket.terminated).toBe(false);
    expect(socket.pings.length).toBeGreaterThanOrEqual(5);
  });

  it("stops pinging once the socket is closed", async () => {
    const { socket, clock } = port();
    socket.finish();
    await flush();
    await clock.advance(RELAY_PING_INTERVAL_MS * 3);
    expect(socket.pings).toEqual([]);
  });

  it("terminates a socket whose send fails, and logs nothing but the error's name", () => {
    const sink = createTestSink();
    installLogger(createLogger({ service: "rakazo-api", sinks: [sink] }));
    const { port: relayPort, socket } = port();
    relayPort.emit({ type: "ready" });
    socket.completeSends(new Error("write failed for secret-text"));
    expect(socket.terminated).toBe(true);
    expect(JSON.stringify(sink.events)).not.toContain("secret-text");
  });

  it("sends audio that waited as soon as the socket has room", () => {
    const { port: relayPort, socket } = port();
    socket.bufferedAmount = RELAY_CLIENT_HIGH_WATER_BYTES + 1;
    relayPort.audio(pcm(640), 3);
    expect(socket.audio()).toEqual([]);
    socket.bufferedAmount = 0;
    relayPort.audio(pcm(640), 3);
    expect(socket.audio()).toHaveLength(2);
  });
});
