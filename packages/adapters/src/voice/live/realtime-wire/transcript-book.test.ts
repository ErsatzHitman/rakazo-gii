import { describe, expect, it } from "vitest";
import { MAX_TRANSCRIPT_ITEM_BYTES, TranscriptBook, TurnSegmenter } from "./transcript-book.js";

describe("TranscriptBook", () => {
  it("grows an item's text and reports all of it each time", () => {
    const book = new TranscriptBook();
    expect(book.append("user", "u1", "look ")).toMatchObject({ text: "look ", final: false });
    expect(book.append("user", "u1", "up")).toMatchObject({ text: "look up", final: false });
  });

  it("replaces the text when the provider sends the whole of it at the end", () => {
    const book = new TranscriptBook();
    book.append("user", "u1", "look up");
    expect(book.finish("user", "u1", "Look up pricing.")).toEqual({
      type: "transcript",
      role: "user",
      itemId: "u1",
      text: "Look up pricing.",
      final: true,
    });
  });

  it("stops growing a finished item", () => {
    const book = new TranscriptBook();
    book.finish("assistant", "a1", "Done.");
    expect(book.append("assistant", "a1", " more")).toMatchObject({ text: "Done.", final: true });
  });

  it("names the latest user item that is final", () => {
    const book = new TranscriptBook();
    expect(book.lastUserItemId()).toBeUndefined();
    book.append("user", "u1", "hi");
    expect(book.lastUserItemId()).toBeUndefined();
    book.finish("user", "u1");
    book.finish("assistant", "a1", "Hello.");
    book.finish("user", "u2", "again");
    expect(book.lastUserItemId()).toBe("u2");
  });

  it("keeps the last user item within the 64-item limit during a long reply", () => {
    const book = new TranscriptBook();
    book.finish("user", "question");
    for (let i = 1; i <= 65; i++) book.finish("assistant", String(i));

    expect(book.isFinal("question")).toBe(true);
    expect(book.has("2")).toBe(false);
    expect(book.has("3")).toBe(true);
    expect(book.has("65")).toBe(true);
  });

  it("cuts an item at 32 KiB without splitting a character", () => {
    const book = new TranscriptBook();
    const event = book.append("assistant", "a1", "é".repeat(MAX_TRANSCRIPT_ITEM_BYTES));
    expect(Buffer.byteLength(event.text)).toBeLessThanOrEqual(MAX_TRANSCRIPT_ITEM_BYTES);
    expect(event.text).not.toContain("�");
    expect(book.append("assistant", "a1", "tail").text).toBe(event.text);
  });

  it("does not fill spare bytes with later deltas after cutting a multibyte character", () => {
    const book = new TranscriptBook();
    const prefix = "a".repeat(MAX_TRANSCRIPT_ITEM_BYTES - 1);
    book.append("user", "u1", `${prefix}€`);
    book.append("user", "u1", "5");
    expect(book.finish("user", "u1").text.slice(prefix.length)).toBe("");
  });
});

describe("TurnSegmenter", () => {
  function segmenter() {
    return new TurnSegmenter(new TranscriptBook());
  }

  it("keeps one item while a speaker keeps talking without a long pause", () => {
    const turns = segmenter();
    turns.push({ role: "user", delta: "What is", startMs: 1000, endMs: 1200 });
    const [event] = turns.push({ role: "user", delta: " the price", startMs: 2400, endMs: 2800 });
    expect(event).toMatchObject({ itemId: "user-1", text: "What is the price", final: false });
  });

  it("starts a new item and finishes the old one when the speaker changes", () => {
    const turns = segmenter();
    turns.push({ role: "user", delta: "Hello", startMs: 0, endMs: 300 });
    expect(turns.push({ role: "assistant", delta: "Hi", startMs: 400, endMs: 600 })).toEqual([
      { type: "transcript", role: "user", itemId: "user-1", text: "Hello", final: true },
      { type: "transcript", role: "assistant", itemId: "assistant-2", text: "Hi", final: false },
    ]);
  });

  it("starts a new item after a gap of more than 1.2 s and not at exactly 1.2 s", () => {
    const turns = segmenter();
    turns.push({ role: "user", delta: "One", startMs: 0, endMs: 100 });
    expect(turns.push({ role: "user", delta: " two", startMs: 1300, endMs: 1400 })).toHaveLength(1);
    expect(turns.push({ role: "user", delta: " three", startMs: 2601, endMs: 2700 })).toEqual([
      expect.objectContaining({ itemId: "user-1", final: true }),
      expect.objectContaining({ itemId: "user-2", text: " three", final: false }),
    ]);
  });

  it("never splits on a gap when the provider gives no timeline", () => {
    const turns = segmenter();
    turns.push({ role: "user", delta: "a" });
    expect(turns.push({ role: "user", delta: "b" })).toEqual([
      expect.objectContaining({ itemId: "user-1", text: "ab" }),
    ]);
  });

  it("finishes the open item of one speaker only", () => {
    const turns = segmenter();
    turns.push({ role: "assistant", delta: "Sure." });
    expect(turns.finishOpen("user")).toBeUndefined();
    expect(turns.openItem("assistant")).toBe("assistant-1");
    expect(turns.finishOpen("assistant")).toMatchObject({ itemId: "assistant-1", final: true });
    expect(turns.openItem("assistant")).toBeUndefined();
  });
});
