/** 24 kHz mono PCM16 is 24 samples of 2 bytes per millisecond. */
const BYTES_PER_MS = 48;

export function pcmToBase64(pcm: Uint8Array): string {
  return Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString("base64");
}

export function base64ToPcm(base64: string): Uint8Array {
  const bytes = Buffer.from(base64, "base64");
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Whole milliseconds of audio in this many bytes of 24 kHz PCM16 mono. */
export function pcmDurationMs(bytes: number): number {
  return Math.floor(bytes / BYTES_PER_MS);
}

/** What the client says it played, never below zero and never above the audio that was forwarded. */
export function clampPlayedMs(playedMs: number, forwardedMs: number): number {
  if (!Number.isFinite(playedMs)) return 0;
  return Math.max(0, Math.min(Math.floor(playedMs), forwardedMs));
}

/**
 * Cuts a byte stream at sample boundaries. A chunk that ends in the middle of a sample leaves its
 * last byte for the next chunk, so a downstream consumer only ever sees whole PCM16 samples.
 */
export class PcmAligner {
  private carry: number | undefined;

  /** Whole samples of this chunk, or undefined when it adds none. */
  push(chunk: Uint8Array): Uint8Array | undefined {
    let bytes = chunk;
    if (this.carry !== undefined) {
      bytes = new Uint8Array(chunk.byteLength + 1);
      bytes[0] = this.carry;
      bytes.set(chunk, 1);
      this.carry = undefined;
    }
    if (bytes.byteLength % 2 === 1) {
      this.carry = bytes[bytes.byteLength - 1];
      bytes = bytes.subarray(0, bytes.byteLength - 1);
    }
    return bytes.byteLength > 0 ? bytes : undefined;
  }
}
