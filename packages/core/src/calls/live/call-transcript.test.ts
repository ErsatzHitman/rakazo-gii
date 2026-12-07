import type { MessageBlock } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { CALL_TRANSCRIPT_MAX_ENTRIES, mergeCallTranscript } from "./call-transcript.js";

const marker = (transcript: { role: "user" | "bot"; text: string; at: string }[]) => ({
  blocks: [{ kind: "voice_call", title: "t", farewell: "f", transcript }] as MessageBlock[],
});
const at = (second: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();

describe("mergeCallTranscript", () => {
  it("returns the message lines when there is no marker or no transcript", () => {
    const lines = [{ role: "user" as const, text: "hi", at: at(1) }];
    expect(mergeCallTranscript(lines, undefined)).toEqual([{ role: "user", text: "hi" }]);
    expect(mergeCallTranscript(lines, marker([]))).toEqual([{ role: "user", text: "hi" }]);
    expect(mergeCallTranscript(lines, { blocks: [{ kind: "text", text: "x" }] })).toEqual([
      { role: "user", text: "hi" },
    ]);
  });

  it("orders stored turns among the message lines by time", () => {
    const merged = mergeCallTranscript(
      [
        { role: "user", text: "look into pricing", at: at(10) },
        { role: "bot", text: "Found it.", at: at(40) },
      ],
      marker([
        { role: "bot", text: "On it.", at: at(12) },
        { role: "user", text: "thanks", at: at(50) },
        { role: "bot", text: "Anytime.", at: at(51) },
      ]),
    );
    expect(merged.map((line) => line.text)).toEqual([
      "look into pricing",
      "On it.",
      "Found it.",
      "thanks",
      "Anytime.",
    ]);
  });

  it("keeps a line without a time where it was", () => {
    const merged = mergeCallTranscript(
      [
        { role: "user", text: "first", at: at(1) },
        { role: "bot", text: "no time" },
        { role: "user", text: "last", at: at(30) },
      ],
      marker([{ role: "bot", text: "between", at: at(20) }]),
    );
    expect(merged.map((line) => line.text)).toEqual(["first", "no time", "between", "last"]);
  });

  it("reads at most 200 stored turns", () => {
    const stored = Array.from({ length: CALL_TRANSCRIPT_MAX_ENTRIES + 20 }, (_, index) => ({
      role: "bot" as const,
      text: `turn ${index}`,
      at: at(index),
    }));
    expect(mergeCallTranscript([], marker(stored))).toHaveLength(CALL_TRANSCRIPT_MAX_ENTRIES);
  });
});
