import { describe, expect, it } from "vitest";
import { MAX_LIVE_AUDIO_FRAME_BYTES } from "./live-voice.js";
import {
  decodeLiveAudioFrame,
  encodeLiveAudioFrame,
  isLiveMicFrame,
  LiveClientFrameSchema,
} from "./live-voice-frames.js";

describe("live client frames", () => {
  it("accepts only the four control frames, with no extra keys", () => {
    for (const frame of [
      { type: "mute", muted: true },
      { type: "playback", generation: 3, playedMs: 1200 },
      { type: "ping" },
      { type: "bye" },
    ]) {
      expect(LiveClientFrameSchema.safeParse(frame).success).toBe(true);
    }
    expect(LiveClientFrameSchema.safeParse({ type: "session.update" }).success).toBe(false);
    expect(LiveClientFrameSchema.safeParse({ type: "ping", model: "x" }).success).toBe(false);
  });
});

describe("live audio frames", () => {
  it("round trips the generation, including the largest one", () => {
    const pcm = new Uint8Array([1, 2, 3, 4]);
    for (const generation of [0, 7, 0xffffffff]) {
      expect(decodeLiveAudioFrame(encodeLiveAudioFrame(generation, pcm))).toEqual({
        generation,
        pcm,
      });
    }
  });

  it("rejects a frame with no audio or one over the size cap", () => {
    expect(decodeLiveAudioFrame(new Uint8Array(4))).toBeUndefined();
    expect(decodeLiveAudioFrame(new Uint8Array(MAX_LIVE_AUDIO_FRAME_BYTES + 5))).toBeUndefined();
    expect(decodeLiveAudioFrame(new Uint8Array(MAX_LIVE_AUDIO_FRAME_BYTES + 4))).toBeDefined();
  });

  it("accepts a mic frame only with audio, an even length and at most 16 KiB", () => {
    expect(isLiveMicFrame(new Uint8Array(0))).toBe(false);
    expect(isLiveMicFrame(new Uint8Array(3))).toBe(false);
    expect(isLiveMicFrame(new Uint8Array(MAX_LIVE_AUDIO_FRAME_BYTES + 2))).toBe(false);
    expect(isLiveMicFrame(new Uint8Array(MAX_LIVE_AUDIO_FRAME_BYTES))).toBe(true);
  });
});
