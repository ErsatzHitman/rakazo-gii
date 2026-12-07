import { LIVE_TOOL_NAMES } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import {
  LIVE_VOICE_TOOLS,
  LiveDelegateArgsSchema,
  LiveStopWorkArgsSchema,
} from "./live-voice.tool-definition.js";

describe("LIVE_VOICE_TOOLS", () => {
  it("is exactly delegate and stop_work", () => {
    expect(LIVE_VOICE_TOOLS.map((tool) => tool.name)).toEqual([...LIVE_TOOL_NAMES]);
  });

  it("takes one request string for delegate and nothing for stop_work", () => {
    const [delegate, stop] = LIVE_VOICE_TOOLS;
    expect(Object.keys(delegate?.inputSchema.properties ?? {})).toEqual(["request"]);
    expect(delegate?.inputSchema.required).toEqual(["request"]);
    expect(stop?.inputSchema.properties).toEqual({});
    expect(stop?.inputSchema.required).toEqual([]);
  });

  it("closes both schemas so a provider sending them strictly refuses extra keys", () => {
    for (const tool of LIVE_VOICE_TOOLS) {
      expect(tool.inputSchema).toMatchObject({ additionalProperties: false });
    }
  });

  it("describes delegate's request as the user's own words", () => {
    expect(LIVE_VOICE_TOOLS[0]?.inputSchema.properties.request?.description).toBe(
      "The user's request in their own words, complete and self-contained.",
    );
  });

  it("carries no em dash", () => {
    expect(JSON.stringify(LIVE_VOICE_TOOLS)).not.toContain("\u2014");
  });
});

describe("tool arguments", () => {
  it("accepts a request and refuses extra keys, empty and oversize requests", () => {
    expect(LiveDelegateArgsSchema.safeParse({ request: "look into pricing" }).success).toBe(true);
    expect(LiveDelegateArgsSchema.safeParse({ request: "x", extra: 1 }).success).toBe(false);
    expect(LiveDelegateArgsSchema.safeParse({}).success).toBe(false);
    expect(LiveDelegateArgsSchema.safeParse({ request: "" }).success).toBe(false);
    expect(LiveDelegateArgsSchema.safeParse({ request: "x".repeat(2001) }).success).toBe(false);
  });

  it("takes no arguments for stop_work", () => {
    expect(LiveStopWorkArgsSchema.safeParse({}).success).toBe(true);
    expect(LiveStopWorkArgsSchema.safeParse({ reason: "now" }).success).toBe(false);
  });
});
