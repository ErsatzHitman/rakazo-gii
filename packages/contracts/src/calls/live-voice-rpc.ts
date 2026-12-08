import { eventIterator, oc } from "@orpc/contract";
import * as z from "zod";
import { Id, IsoDate } from "../ids.js";
import { VoiceStatusSchema } from "../models/voice.js";
import { settingsScopeInput } from "../settings-scope.js";
import {
  LiveClientEventSchema,
  LiveTransportKindSchema,
  MAX_LIVE_ANSWER_SDP_CHARS,
  MAX_LIVE_OFFER_SDP_CHARS,
} from "./live-voice.js";

/** Same rule as threads.endCall: no colon, because the call id is part of a client nonce. */
const LiveCallId = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[^:]+$/);

export const LiveStartInputSchema = z
  .object({
    botId: Id,
    callId: LiveCallId,
    /** What this client can run, never a provider id. */
    transports: z.array(LiveTransportKindSchema).min(1).max(2),
    offerSdp: z.string().min(1).max(MAX_LIVE_OFFER_SDP_CHARS).optional(),
    language: z.string().max(35).optional(),
    /** The sessionId of a session that just dropped; the server adds a recap. */
    resumeOf: Id.optional(),
  })
  .strict()
  .refine((input) => input.transports.includes("webrtc") === (input.offerSdp !== undefined), {
    path: ["offerSdp"],
    message: "Send an offer exactly when webrtc is offered.",
  });
export type LiveStartInput = z.infer<typeof LiveStartInputSchema>;

export const LiveStartResultSchema = z.discriminatedUnion("available", [
  z.object({
    available: z.literal(false),
    reason: z.enum(["off", "not_opted_in", "no_transport", "provider_unavailable"]),
  }),
  z.object({
    available: z.literal(true),
    sessionId: Id,
    maxSeconds: z.number().int().positive(),
    transport: z.discriminatedUnion("type", [
      z.object({ type: z.literal("webrtc"), answerSdp: z.string().max(MAX_LIVE_ANSWER_SDP_CHARS) }),
      z.object({
        type: z.literal("websocket"),
        path: z.string().startsWith("/"),
        ticket: z.string().min(1).max(512),
        expiresAt: IsoDate,
      }),
    ]),
  }),
]);
export type LiveStartResult = z.infer<typeof LiveStartResultSchema>;

/**
 * Refusals the caller can act on throw ClientError subclasses (calls gate off, foreign bot, consent
 * required, VoiceAccountError, rate limit). "Cannot go live" returns `{ available: false }` so the
 * client keeps the turn-based call.
 */
export const liveVoiceRpc = {
  start: oc.input(LiveStartInputSchema).output(LiveStartResultSchema),
  /** The single hang-up path for a live call. Idempotent, also for a dead session; files the marker unless `abandon`. */
  end: oc
    .input(
      z.object({
        botId: Id,
        callId: LiveCallId,
        sessionId: Id,
        durationSeconds: z
          .number()
          .int()
          .nonnegative()
          .max(7 * 24 * 3600)
          .optional(),
        /** The client gave up on this session but the call goes on: close it without the hang-up. */
        abandon: z.boolean().optional(),
      }),
    )
    .output(z.object({ ok: z.literal(true) })),
  /** WebRTC calls only; websocket calls get the same events as relay frames. */
  events: oc.input(z.object({ sessionId: Id })).output(eventIterator(LiveClientEventSchema)),
  setOptIn: oc.input(settingsScopeInput.extend({ enabled: z.boolean() })).output(VoiceStatusSchema),
};
