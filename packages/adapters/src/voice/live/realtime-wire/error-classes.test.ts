import { describe, expect, it } from "vitest";
import { classifyWireError, scrubBody, scrubSecrets, wireErrorEvent } from "./error-classes.js";

const KEY = "sk-live-abcdef123456";

describe("classifyWireError", () => {
  it.each([
    [{ code: "invalid_api_key" }, "auth", true],
    [{ type: "authentication_error" }, "auth", true],
    [{ code: "insufficient_quota" }, "quota", true],
    [{ code: "model_not_found" }, "model_unavailable", true],
    [{ code: "rate_limit_exceeded" }, "rate_limited", false],
    [{ code: "something_else" }, "provider", false],
    [{}, "provider", false],
  ])("classifies %j as %s", (error, code, fatal) => {
    expect(classifyWireError(error)).toMatchObject({ code, fatal });
  });

  it("ignores a cancel that found nothing to cancel", () => {
    expect(classifyWireError({ code: "response_cancel_not_active" })).toBe("ignore");
  });

  it("removes the key and anything shaped like one from the message", () => {
    const result = classifyWireError(
      {
        code: "invalid_api_key",
        message: `Bad key ${KEY} and sk-other-secret-999 via Bearer abcdefgh12345`,
      },
      [KEY],
    );
    expect(result).not.toBe("ignore");
    expect(JSON.stringify(result)).not.toMatch(/sk-live|sk-other|abcdefgh12345/);
  });

  it("cuts a long message", () => {
    const result = classifyWireError({ message: "x".repeat(2000) });
    expect(result === "ignore" ? 0 : result.message.length).toBeLessThanOrEqual(300);
  });
});

describe("wireErrorEvent", () => {
  it("makes a fatal error event, a notice for a rate limit and nothing for noise", () => {
    expect(wireErrorEvent({ code: "invalid_api_key", message: "no" })).toEqual({
      type: "error",
      fatal: true,
      code: "auth",
      message: "no",
    });
    expect(wireErrorEvent({ code: "rate_limit_exceeded" })).toEqual({
      type: "notice",
      code: "rate_limited",
    });
    expect(wireErrorEvent({ code: "other" })).toEqual({ type: "notice", code: "provider" });
    expect(wireErrorEvent({ code: "response_cancel_not_active" })).toBeUndefined();
  });
});

describe("scrub", () => {
  it("removes every secret and ignores one too short to be a key", () => {
    expect(scrubSecrets("a KEYKEY b", ["KEYKEY"])).toBe("a [redacted] b");
    expect(scrubSecrets("abc abc", ["abc"])).toBe("abc abc");
  });

  it("scrubs a parsed body and leaves null alone", () => {
    expect(scrubBody({ error: { message: `bad ${KEY}` } }, [KEY])).toEqual({
      error: { message: "bad [redacted]" },
    });
    expect(scrubBody(null, [KEY])).toBeNull();
  });
});
