import * as z from "zod";
import { LiveClientEventSchema, MAX_LIVE_AUDIO_FRAME_BYTES } from "./live-voice.js";

const MAX_GENERATION = 0xffffffff;
const GENERATION_BYTES = 4;

// Relay: the ticket travels in `Sec-WebSocket-Protocol: rakazo-live.v1, <ticket>`; there is no hello frame.
export const LiveClientFrameSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("mute"), muted: z.boolean() }).strict(),
  /** Cumulative ms actually rendered for this playback generation; at most every 250 ms while playing. */
  z
    .object({
      type: z.literal("playback"),
      generation: z.number().int().min(0).max(MAX_GENERATION),
      playedMs: z.number().int().min(0).max(3_600_000),
    })
    .strict(),
  z.object({ type: z.literal("ping") }).strict(),
  z.object({ type: z.literal("bye") }).strict(),
]);
export type LiveClientFrame = z.infer<typeof LiveClientFrameSchema>;

export const LiveServerFrameSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("event"), event: LiveClientEventSchema }),
  /** Barge-in: drop queued playout and any chunk below this generation. */
  z.object({
    type: z.literal("flush"),
    generation: z.number().int().min(0).max(MAX_GENERATION),
    itemId: z.string().max(128),
  }),
  z.object({ type: z.literal("pong") }),
]);
export type LiveServerFrame = z.infer<typeof LiveServerFrameSchema>;

/** Binary client to server: raw PCM16 mono 24 kHz, even length, at most 16 KiB. */
export function isLiveMicFrame(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength > 0 &&
    bytes.byteLength % 2 === 0 &&
    bytes.byteLength <= MAX_LIVE_AUDIO_FRAME_BYTES
  );
}

/** Binary server to client: uint32 LE generation, then PCM16 mono 24 kHz. */
export function encodeLiveAudioFrame(generation: number, pcm: Uint8Array): Uint8Array {
  if (!Number.isInteger(generation) || generation < 0 || generation > MAX_GENERATION) {
    throw new RangeError("Playback generation must be a uint32.");
  }
  const frame = new Uint8Array(GENERATION_BYTES + pcm.byteLength);
  new DataView(frame.buffer).setUint32(0, generation, true);
  frame.set(pcm, GENERATION_BYTES);
  return frame;
}

/** Undefined for a frame with no audio, or one larger than a generation plus 16 KiB of audio. */
export function decodeLiveAudioFrame(
  frame: Uint8Array,
): { generation: number; pcm: Uint8Array } | undefined {
  if (
    frame.byteLength <= GENERATION_BYTES ||
    frame.byteLength > GENERATION_BYTES + MAX_LIVE_AUDIO_FRAME_BYTES
  ) {
    return undefined;
  }
  const generation = new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(
    0,
    true,
  );
  return { generation, pcm: frame.subarray(GENERATION_BYTES) };
}
