import { describe, expect, it } from "vitest";
import type { LiveErrorCode } from "./live-voice.js";
import { LiveVoiceError, liveErrorIsFatal } from "./live-voice-errors.js";

describe("liveErrorIsFatal", () => {
  it.each<[LiveErrorCode, boolean]>([
    ["auth", true],
    ["quota", true],
    ["model_unavailable", true],
    ["closed", true],
    ["rate_limited", false],
    ["provider", false],
    ["network", false],
    ["protocol", false],
  ])("%s is fatal: %s", (code, fatal) => {
    expect(liveErrorIsFatal(code)).toBe(fatal);
  });
});

describe("LiveVoiceError", () => {
  it("carries its code and cause", () => {
    const cause = new Error("socket closed");
    const error = new LiveVoiceError("network", "Lost the provider.", { cause });
    expect(error).toMatchObject({ code: "network", name: "LiveVoiceError", cause });
  });
});
