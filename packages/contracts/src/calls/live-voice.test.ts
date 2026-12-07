import { describe, expect, it } from "vitest";
import type { LiveClientEvent, LiveEndReason } from "./live-voice.js";
import {
  LIVE_TRANSPORT_KINDS,
  LiveClientEventSchema,
  LiveEndReasonSchema,
  liveEndRetryable,
  MAX_LIVE_CAPTION_CHARS,
} from "./live-voice.js";
import { LiveStartInputSchema, LiveStartResultSchema } from "./live-voice-rpc.js";

const startInput = { botId: "bot_1", callId: "call-1" };

describe("live client events", () => {
  const events: LiveClientEvent[] = [
    { type: "ready" },
    { type: "caption", role: "assistant", itemId: "item-1", text: "Hello", final: false },
    { type: "speaking", who: "user", speaking: true },
    { type: "interrupted", itemId: "item-1" },
    { type: "notice", code: "rate_limited" },
    { type: "ended", reason: "hangup" },
  ];

  it.each(events)("round trips a $type event", (event) => {
    expect(LiveClientEventSchema.parse(JSON.parse(JSON.stringify(event)))).toEqual(event);
  });

  it("rejects an unknown type and a caption over the cap", () => {
    expect(LiveClientEventSchema.safeParse({ type: "tool_call" }).success).toBe(false);
    const caption = (text: string) => ({
      type: "caption",
      role: "user",
      itemId: "item-1",
      text,
      final: true,
    });
    expect(
      LiveClientEventSchema.safeParse(caption("a".repeat(MAX_LIVE_CAPTION_CHARS))).success,
    ).toBe(true);
    expect(
      LiveClientEventSchema.safeParse(caption("a".repeat(MAX_LIVE_CAPTION_CHARS + 1))).success,
    ).toBe(false);
  });
});

describe("liveEndRetryable", () => {
  it("is true only for a provider or server failure", () => {
    const retryable = LiveEndReasonSchema.options.filter((reason: LiveEndReason) =>
      liveEndRetryable(reason),
    );
    expect(retryable).toEqual(["provider_closed", "provider_error", "server_shutdown"]);
  });
});

describe("live start", () => {
  it("requires an offer exactly when webrtc is offered", () => {
    const parse = (input: object) => LiveStartInputSchema.safeParse({ ...startInput, ...input });
    expect(parse({ transports: ["webrtc"], offerSdp: "v=0" }).success).toBe(true);
    expect(parse({ transports: [...LIVE_TRANSPORT_KINDS], offerSdp: "v=0" }).success).toBe(true);
    expect(parse({ transports: ["websocket"] }).success).toBe(true);
    expect(parse({ transports: ["webrtc"] }).success).toBe(false);
    expect(parse({ transports: ["websocket"], offerSdp: "v=0" }).success).toBe(false);
  });

  it("is strict, so a client cannot choose a model, voice or tools", () => {
    for (const extra of [{ model: "x" }, { voiceId: "x" }, { tools: [] }]) {
      expect(
        LiveStartInputSchema.safeParse({ ...startInput, transports: ["websocket"], ...extra })
          .success,
      ).toBe(false);
    }
  });

  it("parses both result branches", () => {
    expect(LiveStartResultSchema.parse({ available: false, reason: "off" })).toEqual({
      available: false,
      reason: "off",
    });
    const base = { available: true, sessionId: "sess_1", maxSeconds: 600 } as const;
    expect(
      LiveStartResultSchema.safeParse({
        ...base,
        transport: { type: "webrtc", answerSdp: "v=0" },
      }).success,
    ).toBe(true);
    expect(
      LiveStartResultSchema.safeParse({
        ...base,
        transport: {
          type: "websocket",
          path: "/api/voice/live/relay",
          ticket: "ticket",
          expiresAt: "2026-12-07T10:00:30.000Z",
        },
      }).success,
    ).toBe(true);
  });
});
