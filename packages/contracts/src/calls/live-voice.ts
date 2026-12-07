import * as z from "zod";

export const LIVE_TRANSPORT_KINDS = ["webrtc", "websocket"] as const;
export const LiveTransportKindSchema = z.enum(LIVE_TRANSPORT_KINDS);
export type LiveTransportKind = z.infer<typeof LiveTransportKindSchema>;

export const LIVE_TOOL_NAMES = ["delegate", "stop_work"] as const;
export type LiveToolName = (typeof LIVE_TOOL_NAMES)[number];

export const LIVE_AUDIO_SAMPLE_RATE = 24_000;
export const MAX_LIVE_AUDIO_FRAME_BYTES = 16 * 1024;
export const MAX_LIVE_TEXT_FRAME_BYTES = 4 * 1024;
export const MAX_LIVE_OFFER_SDP_CHARS = 16 * 1024;
export const MAX_LIVE_ANSWER_SDP_CHARS = 32 * 1024;
export const MAX_LIVE_CAPTION_CHARS = 600;
export const LIVE_RELAY_PATH = "/api/voice/live/relay";
export const LIVE_RELAY_PROTOCOL = "rakazo-live.v1";
export const LIVE_RELAY_TICKET_TTL_SECONDS = 30;

export const NarrationKindSchema = z.enum([
  "failure",
  "ask",
  "screen",
  "result",
  "status",
  "heartbeat",
]);
export type NarrationKind = z.infer<typeof NarrationKindSchema>;

export const DelegateStatusSchema = z.enum([
  "started",
  "steered",
  "answered",
  "needs_screen",
  "needs_user",
  "unclear",
  "busy",
  "stopped",
  "nothing_to_stop",
]);
export type DelegateStatus = z.infer<typeof DelegateStatusSchema>;
export const DelegateResultSchema = z.object({
  status: DelegateStatusSchema,
  /** One sentence for the voice model, built by delegateResultNote() in live-voice.prompt.ts. */
  note: z.string().max(500),
});
export type DelegateResult = z.infer<typeof DelegateResultSchema>;

export const LiveEndReasonSchema = z.enum([
  "hangup",
  "farewell",
  "idle",
  "max_length",
  "provider_closed",
  "provider_error",
  "quota",
  "superseded",
  "signed_out",
  "server_shutdown",
]);
export type LiveEndReason = z.infer<typeof LiveEndReasonSchema>;
/** True when a client may try one resume (`resumeOf`); every other reason is final. */
export function liveEndRetryable(reason: LiveEndReason): boolean {
  return (
    reason === "provider_closed" || reason === "provider_error" || reason === "server_shutdown"
  );
}

const LiveItemId = z.string().min(1).max(128);
/** What a client may learn about a live call. No provider names, no raw provider text. */
export const LiveClientEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready") }),
  /** `text` is the tail (at most MAX_LIVE_CAPTION_CHARS) of the item's cumulative text. */
  z.object({
    type: z.literal("caption"),
    role: z.enum(["user", "assistant"]),
    itemId: LiveItemId,
    text: z.string().max(MAX_LIVE_CAPTION_CHARS),
    final: z.boolean(),
  }),
  z.object({
    type: z.literal("speaking"),
    who: z.enum(["user", "assistant"]),
    speaking: z.boolean(),
  }),
  z.object({ type: z.literal("interrupted"), itemId: LiveItemId }),
  z.object({ type: z.literal("notice"), code: z.enum(["rate_limited", "provider"]) }),
  z.object({ type: z.literal("ended"), reason: LiveEndReasonSchema }),
]);
export type LiveClientEvent = z.infer<typeof LiveClientEventSchema>;

const LiveChoice = z.object({ id: z.string(), label: z.string() });
export const LiveVoiceCatalogSchema = z.object({
  models: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        default: z.boolean().optional(),
        transports: z.array(LiveTransportKindSchema).min(1),
        voices: z.array(LiveChoice).min(1),
        defaultVoiceId: z.string(),
        billing: z.enum(["seconds", "tokens"]),
      }),
    )
    .min(1),
});
export type LiveVoiceCatalog = z.infer<typeof LiveVoiceCatalogSchema>;

/** Present on VoiceStatus only when the selected provider and model can hold a live call. */
export const LiveVoiceStatusSchema = z.object({
  /** Configured, enabled, and (user-funded) opted in. */
  available: z.boolean(),
  funding: z.enum(["operator", "user"]),
  /** Always true when operator-funded. */
  optedIn: z.boolean(),
  /** Transports of the selected model; clients intersect with what they can run. */
  transports: z.array(LiveTransportKindSchema),
  /** Model label for the settings row. */
  label: z.string(),
  /** Label of the unused WebRTC data channel the browser must create before its offer. */
  dataChannelLabel: z.string().max(64).optional(),
});
export type LiveVoiceStatus = z.infer<typeof LiveVoiceStatusSchema>;
