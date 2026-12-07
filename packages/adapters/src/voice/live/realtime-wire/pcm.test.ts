import { describe, expect, it } from "vitest";
import { base64ToPcm, clampPlayedMs, PcmAligner, pcmDurationMs, pcmToBase64 } from "./pcm.js";

describe("pcm", () => {
  it("round-trips bytes through base64", () => {
    const pcm = Uint8Array.from([0, 1, 254, 255, 7, 8]);
    expect(base64ToPcm(pcmToBase64(pcm))).toEqual(pcm);
  });

  it("keeps the view's own bytes when encoding a slice of a larger buffer", () => {
    const backing = Uint8Array.from([9, 9, 1, 2, 9, 9]);
    expect(base64ToPcm(pcmToBase64(backing.subarray(2, 4)))).toEqual(Uint8Array.from([1, 2]));
  });

  it("counts 48 bytes per millisecond and rounds down", () => {
    expect(pcmDurationMs(0)).toBe(0);
    expect(pcmDurationMs(47)).toBe(0);
    expect(pcmDurationMs(48)).toBe(1);
    expect(pcmDurationMs(48_000)).toBe(1000);
  });

  it("clamps what was played between zero and what was forwarded", () => {
    expect(clampPlayedMs(800, 2000)).toBe(800);
    expect(clampPlayedMs(5000, 2000)).toBe(2000);
    expect(clampPlayedMs(-5, 2000)).toBe(0);
    expect(clampPlayedMs(Number.NaN, 2000)).toBe(0);
    expect(clampPlayedMs(12.9, 2000)).toBe(12);
  });
});

describe("PcmAligner", () => {
  it("passes whole samples through", () => {
    const aligner = new PcmAligner();
    expect(aligner.push(Uint8Array.from([1, 2, 3, 4]))).toEqual(Uint8Array.from([1, 2, 3, 4]));
  });

  it("carries an odd last byte into the next chunk", () => {
    const aligner = new PcmAligner();
    expect(aligner.push(Uint8Array.from([1, 2, 3]))).toEqual(Uint8Array.from([1, 2]));
    expect(aligner.push(Uint8Array.from([4, 5, 6]))).toEqual(Uint8Array.from([3, 4, 5, 6]));
  });

  it("returns nothing for a chunk that only completes a sample", () => {
    const aligner = new PcmAligner();
    expect(aligner.push(Uint8Array.from([1]))).toBeUndefined();
    expect(aligner.push(Uint8Array.from([2]))).toEqual(Uint8Array.from([1, 2]));
  });

  it("carries a byte across three odd chunks without losing or inventing any", () => {
    const aligner = new PcmAligner();
    const out = [
      aligner.push(Uint8Array.from([1, 2, 3])),
      aligner.push(Uint8Array.from([4, 5, 6])),
      aligner.push(Uint8Array.from([7])),
    ];
    expect(out.flatMap((chunk) => (chunk ? [...chunk] : []))).toEqual(
      [1, 2, 3, 4, 5, 6, 7].slice(0, 6),
    );
  });
});
