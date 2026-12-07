import { describe, expect, it } from "vitest";
import { parseDelegateArguments, ToolCallLedger } from "./tool-call-ledger.js";

describe("ToolCallLedger", () => {
  it("claims an id once", () => {
    const ledger = new ToolCallLedger();
    expect(ledger.claim("call_1")).toBe(true);
    expect(ledger.claim("call_1")).toBe(false);
    expect(ledger.claim("call_2")).toBe(true);
  });

  it.each(["", "has space", "semi;colon", "a".repeat(101), "colon:inside"])(
    "refuses the malformed id %j",
    (id) => {
      expect(new ToolCallLedger().claim(id)).toBe(false);
    },
  );

  it("accepts the longest well-formed id", () => {
    expect(new ToolCallLedger().claim("A".repeat(100))).toBe(true);
  });
});

describe("parseDelegateArguments", () => {
  it("reads a JSON string and trims the request", () => {
    expect(parseDelegateArguments('{"request":"  check the calendar \\n"}')).toEqual({
      request: "check the calendar",
    });
  });

  it("reads an object", () => {
    expect(parseDelegateArguments({ request: "x" })).toEqual({ request: "x" });
  });

  it("cuts the request at 4,000 characters", () => {
    expect(parseDelegateArguments({ request: "a".repeat(5000) })?.request).toHaveLength(4000);
  });

  it.each([undefined, null, 5, "not json", "[]", '{"request":5}', "{}", []])(
    "returns undefined for %j",
    (raw) => {
      expect(parseDelegateArguments(raw)).toBeUndefined();
    },
  );

  it("keeps an empty request so the server can ask what was meant", () => {
    expect(parseDelegateArguments({ request: "   " })).toEqual({ request: "" });
  });
});
