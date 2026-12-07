import type { LiveClientFrame, LiveServerFrame } from "@rakazo/contracts";
import {
  isLiveMicFrame,
  LiveClientFrameSchema,
  LiveServerFrameSchema,
  MAX_LIVE_AUDIO_FRAME_BYTES,
  MAX_LIVE_TEXT_FRAME_BYTES,
} from "@rakazo/contracts";
import type { RawData } from "ws";

/** What one inbound relay frame means. Content is never kept past parsing. */
export type ParsedClientFrame =
  | { kind: "mic"; pcm: Uint8Array }
  | { kind: "control"; frame: LiveClientFrame };

/** The largest message the socket server accepts: one audio frame plus a little slack. */
export const MAX_RELAY_PAYLOAD_BYTES = MAX_LIVE_AUDIO_FRAME_BYTES + 8;

function bytesOf(data: RawData): Uint8Array {
  if (Array.isArray(data)) return Buffer.concat(data);
  return data instanceof ArrayBuffer ? new Uint8Array(data) : data;
}

/**
 * Text frames are the closed control schema, binary frames are microphone audio. Anything else,
 * malformed, oversized or carrying a field the schema does not name, is undefined: the caller
 * closes the socket without echoing what it received.
 */
export function parseClientFrame(data: RawData, isBinary: boolean): ParsedClientFrame | undefined {
  const bytes = bytesOf(data);
  if (isBinary) return isLiveMicFrame(bytes) ? { kind: "mic", pcm: bytes } : undefined;
  if (bytes.byteLength > MAX_LIVE_TEXT_FRAME_BYTES) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(
      Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8"),
    );
  } catch {
    return undefined;
  }
  const parsed = LiveClientFrameSchema.safeParse(json);
  return parsed.success ? { kind: "control", frame: parsed.data } : undefined;
}

/** Undefined for a frame the contract does not allow, so a caller's mistake never reaches a client. */
export function encodeServerFrame(frame: LiveServerFrame): string | undefined {
  const parsed = LiveServerFrameSchema.safeParse(frame);
  return parsed.success ? JSON.stringify(parsed.data) : undefined;
}

/** Splits provider audio into frames a client accepts: at most 16 KiB each, on a sample boundary. */
export function* audioFrameSlices(pcm: Uint8Array): Generator<Uint8Array> {
  for (let offset = 0; offset < pcm.byteLength; offset += MAX_LIVE_AUDIO_FRAME_BYTES) {
    const end = Math.min(offset + MAX_LIVE_AUDIO_FRAME_BYTES, pcm.byteLength);
    // A trailing odd byte is half a sample and cannot be played.
    const even = end - ((end - offset) % 2);
    if (even > offset) yield pcm.subarray(offset, even);
  }
}

/** Frames per second the relay accepts from one client; a microphone sends about 50. */
export const INBOUND_FRAMES_PER_SECOND = 120;

/** A refilling allowance: `take` is false when the sender is going faster than `perSecond`. */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly perSecond: number,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = perSecond;
    this.last = now();
  }

  take(): boolean {
    const at = this.now();
    this.tokens = Math.min(
      this.perSecond,
      this.tokens + (Math.max(0, at - this.last) / 1000) * this.perSecond,
    );
    this.last = at;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
