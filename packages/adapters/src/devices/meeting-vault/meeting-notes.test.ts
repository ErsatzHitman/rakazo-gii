import { describe, expect, it } from "vitest";
import { buildMeetingNotes } from "./meeting-notes.js";

const turn = (text: string, startMs = 0, speaker = "Ari") => ({ text, startMs, speaker });

describe("buildMeetingNotes", () => {
  it("quotes the decision sentence, keeping its wording, source and turn time", () => {
    const { decisions } = buildMeetingNotes([
      turn("Both colors work. We’ve agreed on “Ocean Blue”. Thanks!", 61_999),
      turn("Decision: keep the original logo.", 72_000, "Sam"),
      turn("We decided not to change the name.", 123_456),
    ]);
    expect(decisions).toEqual([
      "[1:01] Ari: “We’ve agreed on “Ocean Blue”.”",
      "[1:12] Sam: “Decision: keep the original logo.”",
      "[2:03] Ari: “We decided not to change the name.”",
    ]);
  });

  it("does not promote speculation, denials, unresolved choices or promises to decisions", () => {
    const { decisions } = buildMeetingNotes([
      turn("Should we go with blue? We agreed on blue, right?"),
      turn("We didn't decide. I never said we agreed to that."),
      turn("If we decided to move, would we lose the deposit?"),
      turn("The decision is still open. Decision: pending."),
      turn("Decision: we haven’t decided. We agreed on nothing."),
      turn("Let's use blue. I'll send the palette tomorrow."),
    ]);
    expect(decisions).toEqual([]);
  });

  it("samples across the conversation and keeps multilingual text and attribution", () => {
    const { summary } = buildMeetingNotes([
      turn("Welcome. The north route has reopened."),
      ...Array.from({ length: 30 }, () => turn("The ferry is running on time.")),
      turn("La gare est fermée.", 30_000, "René"),
      ...Array.from({ length: 30 }, () => turn("The ferry is running on time.")),
      turn("最終便は午後九時です。", 60_000, "明"),
    ]);
    expect(summary.split("\n\n")).toEqual([
      "[0:00] Ari: “The north route has reopened.”",
      "[0:00] Ari: “The ferry is running on time.”",
      "[0:30] René: “La gare est fermée.”",
      "[1:00] 明: “最終便は午後九時です。”",
    ]);
  });

  it("keeps speaker names and quotes from creating Markdown links, blocks or HTML", () => {
    const { summary, decisions } = buildMeetingNotes([
      turn("Decision: use [this](https://example.test) `<b>`.", 0, "**A**\n# B"),
    ]);
    expect(summary).toBe(
      "[0:00] \\*\\*A\\*\\* \\# B: “Decision: use \\[this\\](https\\://example.test) \\`\\<b\\>\\`.”",
    );
    expect(decisions).toEqual([summary]);
  });

  it("bounds escaped notes without splitting surrogate pairs or repeating a decision", () => {
    const long = turn(`Decision: use this pattern: ${"😀*".repeat(10_000)}`, 0, "_".repeat(256));
    const { summary, decisions } = buildMeetingNotes([
      long,
      long,
      ...Array.from({ length: 150 }, (_, index) => turn(`We decided to keep item ${index}.`)),
    ]);
    expect(summary.length).toBeLessThanOrEqual(16_000);
    expect(decisions).toHaveLength(100);
    expect(decisions.every((line) => line.length <= 4096)).toBe(true);
    expect(decisions[1]).toContain("keep item 0.");
    expect([summary, ...decisions].join("")).not.toMatch(/\p{Cs}/u);
  });
});
