import { encodeLiveAudioFrame, MAX_LIVE_AUDIO_FRAME_BYTES } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import {
  audioFrameSlices,
  encodeServerFrame,
  INBOUND_FRAMES_PER_SECOND,
  parseClientFrame,
  TokenBucket,
} from "./frame-codec.js";

const text = (value: unknown) =>
  parseClientFrame(Buffer.from(typeof value === "string" ? value : JSON.stringify(value)), false);

describe("parseClientFrame", () => {
  it("reads the four control frames", () => {
    expect(text({ type: "mute", muted: true })).toEqual({
      kind: "control",
      frame: { type: "mute", muted: true },
    });
    expect(text({ type: "playback", generation: 3, playedMs: 1200 })).toMatchObject({
      kind: "control",
    });
    expect(text({ type: "ping" })).toMatchObject({ kind: "control" });
    expect(text({ type: "bye" })).toMatchObject({ kind: "control" });
  });

  it("refuses unknown types, extra keys, ids a client must not name, and malformed JSON", () => {
    expect(text({ type: "session.update" })).toBeUndefined();
    expect(text({ type: "mute", muted: true, extra: 1 })).toBeUndefined();
    expect(text({ type: "mute", muted: true, sessionId: "other-session" })).toBeUndefined();
    expect(text({ type: "ping", botId: "other-bot" })).toBeUndefined();
    expect(text("{not json")).toBeUndefined();
    expect(text("[]")).toBeUndefined();
  });

  it("refuses a text frame over 4 KiB even when it is valid JSON", () => {
    expect(text(JSON.stringify({ type: "ping", pad: "x".repeat(4096) }))).toBeUndefined();
  });

  it("accepts microphone audio of whole samples up to 16 KiB and nothing else", () => {
    const frame = (bytes: number) => parseClientFrame(Buffer.alloc(bytes), true);
    expect(frame(2)).toMatchObject({ kind: "mic" });
    expect(frame(MAX_LIVE_AUDIO_FRAME_BYTES)).toMatchObject({ kind: "mic" });
    expect(frame(0)).toBeUndefined();
    expect(frame(3)).toBeUndefined();
    expect(frame(MAX_LIVE_AUDIO_FRAME_BYTES + 2)).toBeUndefined();
  });

  it("joins fragments and reads an ArrayBuffer", () => {
    const json = JSON.stringify({ type: "ping" });
    const half = Math.floor(json.length / 2);
    expect(
      parseClientFrame([Buffer.from(json.slice(0, half)), Buffer.from(json.slice(half))], false),
    ).toMatchObject({ kind: "control" });
    expect(
      parseClientFrame(new Uint8Array(Buffer.from(json)).buffer as ArrayBuffer, false),
    ).toMatchObject({ kind: "control" });
  });
});

describe("encodeServerFrame", () => {
  it("encodes frames the contract allows and refuses the rest", () => {
    expect(encodeServerFrame({ type: "pong" })).toBe('{"type":"pong"}');
    expect(encodeServerFrame({ type: "event", event: { type: "ended", reason: "idle" } })).toBe(
      '{"type":"event","event":{"type":"ended","reason":"idle"}}',
    );
    expect(
      encodeServerFrame({
        type: "event",
        event: {
          type: "caption",
          role: "user",
          itemId: "item",
          text: "x".repeat(601),
          final: true,
        },
      }),
    ).toBeUndefined();
  });
});

describe("audioFrameSlices", () => {
  it("cuts audio into frames a client accepts, dropping half a trailing sample", () => {
    const pcm = new Uint8Array(MAX_LIVE_AUDIO_FRAME_BYTES * 2 + 5);
    const slices = [...audioFrameSlices(pcm)];
    expect(slices.map((slice) => slice.byteLength)).toEqual([
      MAX_LIVE_AUDIO_FRAME_BYTES,
      MAX_LIVE_AUDIO_FRAME_BYTES,
      4,
    ]);
    for (const slice of slices)
      expect(encodeLiveAudioFrame(1, slice).byteLength).toBeGreaterThan(4);
    expect([...audioFrameSlices(new Uint8Array(1))]).toEqual([]);
  });
});

describe("TokenBucket", () => {
  it("allows a second's worth at once, then refills with time", () => {
    let now = 0;
    const bucket = new TokenBucket(INBOUND_FRAMES_PER_SECOND, () => now);
    for (let index = 0; index < INBOUND_FRAMES_PER_SECOND; index += 1)
      expect(bucket.take()).toBe(true);
    expect(bucket.take()).toBe(false);
    now += 1000 / INBOUND_FRAMES_PER_SECOND;
    expect(bucket.take()).toBe(true);
    expect(bucket.take()).toBe(false);
    now += 10_000;
    for (let index = 0; index < INBOUND_FRAMES_PER_SECOND; index += 1)
      expect(bucket.take()).toBe(true);
    expect(bucket.take()).toBe(false);
  });
});
