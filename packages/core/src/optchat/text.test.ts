import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { OPTCHAT_LIMITS, optChatLimits } from "./limits.js";
import {
  clipToolOutput,
  cutAtLimit,
  fitsLine,
  lengthRuler,
  mergeSource,
  oneLine,
  renderView,
  shortestAttempt,
  UNBUILT_LINE_TEXT,
  utf8Bytes,
} from "./text.js";

const WELL_FORMED = fc.string({ unit: "grapheme", maxLength: 80 });

describe("limits", () => {
  it("lets a caller override a limit", () => {
    expect(optChatLimits().lineBytes).toBe(512);
    expect(optChatLimits({ lineBytes: 64, viewHighBytes: 10 })).toEqual({
      ...OPTCHAT_LIMITS,
      lineBytes: 64,
      viewHighBytes: 10,
    });
  });
});

describe("rendering", () => {
  it("renders one line per node, unbuilt ones as the placeholder, newlines as spaces", () => {
    const rendered = renderView(
      [
        { level: 3, index: 5 },
        { level: 0, index: 48 },
      ],
      (key) => (key.level === 3 ? "a\nb\r\nc" : undefined),
    );
    expect(rendered).toBe(`<chat>\n40+8|a b c\n48+1|${UNBUILT_LINE_TEXT}\n</chat>`);
    expect(renderView([], () => undefined)).toBe("<chat>\n</chat>");
    expect(oneLine("x\ny")).toBe("x y");
  });
});

describe("line size", () => {
  it("counts UTF-8 bytes", () => {
    expect(utf8Bytes("aé中😀")).toBe(10);
  });

  it("draws a ruler as long as the line limit", () => {
    expect(lengthRuler()).toBe("-".repeat(512));
    expect(lengthRuler(8)).toBe("--------");
  });

  it("fits a line of at most the limit", () => {
    expect(fitsLine("é".repeat(256))).toBe(true);
    expect(fitsLine("é".repeat(257))).toBe(false);
    expect(fitsLine("abcd", 3)).toBe(false);
  });

  it("keeps the shortest attempt, the earliest among equals", () => {
    expect(shortestAttempt([])).toBeUndefined();
    expect(shortestAttempt(["bbb", "aa", "cc", "dddd"])).toBe("aa");
  });

  it("joins two short lines with a newline", () => {
    expect(mergeSource("a", "b")).toBe("a\nb");
  });

  it("cuts at the limit without splitting a code point", () => {
    fc.assert(
      fc.property(WELL_FORMED, fc.integer({ min: 0, max: 120 }), (text, limit) => {
        const cut = cutAtLimit(text, limit);
        expect(text.startsWith(cut)).toBe(true);
        expect(utf8Bytes(cut)).toBeLessThanOrEqual(limit);
        expect(new TextDecoder().decode(new TextEncoder().encode(cut))).toBe(cut);
        const [nextCodePoint] = text.slice(cut.length);
        if (nextCodePoint !== undefined) {
          expect(utf8Bytes(cut) + utf8Bytes(nextCodePoint)).toBeGreaterThan(limit);
        }
      }),
    );
  });
});

describe("tool output", () => {
  it("clips to its head and tail, in the limit in all", () => {
    expect(clipToolOutput("short", 10)).toBe("short");
    expect(clipToolOutput("0123456789abcdef", 10)).toBe("01234bcdef");
    expect(clipToolOutput("x".repeat(40_000)).length).toBe(30_000);
  });

  it("never leaves half a surrogate pair at a clip", () => {
    const clipped = clipToolOutput("😀".repeat(20), 11);
    expect(new TextDecoder().decode(new TextEncoder().encode(clipped))).toBe(clipped);
    expect(clipped.length).toBeLessThanOrEqual(11);
  });
});
