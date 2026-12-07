import type { LiveClientEvent } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { createLiveCaptions, LIVE_CAPTION_TAIL_CHARS } from "./live-captions.js";

const caption = (
  role: "user" | "assistant",
  itemId: string,
  text: string,
  final = false,
): LiveClientEvent => ({ type: "caption", role, itemId, text, final });

describe("live captions", () => {
  it("replaces the caption with each cumulative event, never appends", () => {
    const captions = createLiveCaptions();
    captions.apply(caption("assistant", "a1", "Sure"));
    captions.apply(caption("assistant", "a1", "Sure, one moment"));
    expect(captions.state().caption).toBe("Sure, one moment");
  });

  it("keeps the last 160 characters of a long item without splitting a character", () => {
    const captions = createLiveCaptions();
    const text = `${"x".repeat(300)}😀${"y".repeat(158)}`;
    captions.apply(caption("assistant", "a1", text));
    const tail = captions.state().caption;
    expect(tail.length).toBeLessThanOrEqual(LIVE_CAPTION_TAIL_CHARS);
    expect(tail.length).toBeGreaterThan(LIVE_CAPTION_TAIL_CHARS - 2);
    expect(text.endsWith(tail)).toBe(true);
    expect(tail).not.toMatch(/^[\udc00-\udfff]/);
  });

  it("does not let a late user final take the assistant's caption", () => {
    const captions = createLiveCaptions();
    captions.apply(caption("assistant", "a1", "Working on it."));
    captions.apply(caption("user", "u1", "look into pricing", true));
    expect(captions.state()).toMatchObject({
      caption: "Working on it.",
      heard: "look into pricing",
    });
  });

  it("follows the newest item of a speaker and ignores a late event for an older one", () => {
    const captions = createLiveCaptions();
    captions.apply(caption("assistant", "a1", "First"));
    captions.apply(caption("assistant", "a2", "Second"));
    captions.apply(caption("assistant", "a1", "First, finished", true));
    expect(captions.state().caption).toBe("Second");
    expect(captions.state().exchanges).toEqual([{ role: "bot", text: "First, finished" }]);
  });

  it("adds a final once per item and lets a repeated final replace it in place", () => {
    const captions = createLiveCaptions();
    captions.apply(caption("user", "u1", "hello", true));
    captions.apply(caption("assistant", "a1", "Hi there", true));
    captions.apply(caption("user", "u1", "hello again", true));
    expect(captions.state().exchanges).toEqual([
      { role: "user", text: "hello again" },
      { role: "bot", text: "Hi there" },
    ]);
  });

  it("keeps partial text out of the exchanges", () => {
    const captions = createLiveCaptions();
    captions.apply(caption("assistant", "a1", "Partial"));
    expect(captions.state().exchanges).toEqual([]);
  });

  it("stops a turn at 32 KiB", () => {
    const captions = createLiveCaptions();
    captions.apply(caption("assistant", "a1", "z".repeat(40 * 1024), true));
    expect(captions.state().exchanges[0]?.text.length).toBe(32 * 1024);
  });

  it("tracks who is speaking and clears the assistant on interruption", () => {
    const captions = createLiveCaptions();
    captions.apply({ type: "speaking", who: "assistant", speaking: true });
    captions.apply({ type: "speaking", who: "user", speaking: true });
    expect(captions.state()).toMatchObject({ assistantSpeaking: true, userSpeaking: true });
    captions.apply({ type: "interrupted", itemId: "a1" });
    expect(captions.state()).toMatchObject({ assistantSpeaking: false, userSpeaking: true });
  });

  it("leaves the text alone on ready, notice and ended", () => {
    const captions = createLiveCaptions();
    captions.apply(caption("assistant", "a1", "Hi", true));
    const before = captions.state();
    captions.apply({ type: "ready" });
    captions.apply({ type: "notice", code: "provider" });
    captions.apply({ type: "ended", reason: "hangup" });
    expect(captions.state()).toEqual(before);
  });

  it("starts over on reset", () => {
    const captions = createLiveCaptions();
    captions.apply(caption("assistant", "a1", "Hi", true));
    captions.reset();
    expect(captions.state()).toEqual({
      caption: "",
      heard: "",
      exchanges: [],
      assistantSpeaking: false,
      userSpeaking: false,
    });
    captions.apply(caption("assistant", "a1", "Again", true));
    expect(captions.state().exchanges).toEqual([{ role: "bot", text: "Again" }]);
  });
});
