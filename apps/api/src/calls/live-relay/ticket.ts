import { createHmac, timingSafeEqual } from "node:crypto";
import { LIVE_RELAY_TICKET_TTL_SECONDS, LiveTransportKindSchema } from "@rakazo/contracts";
import { z } from "zod";
import type { LivePlan, LiveTicketCodec } from "../live/live-seams.js";

/** The longest ticket a start result may carry (LiveStartResultSchema). */
const MAX_TICKET_CHARS = 512;
const TICKET_VERSION = 1;

/**
 * Derived from the shared encryption key for this purpose only, so a leaked ticket secret
 * reveals nothing else (the user device forwarding secret follows the same pattern).
 */
export function liveRelayTicketSecret(encryptionKey: string): string {
  return createHmac("sha256", encryptionKey).update("live-relay-ticket").digest("hex");
}

const Field = z.string().min(1).max(200);
/**
 * The plan travels as a closed tuple, not an object, so a ticket stays well under its size cap
 * and an extra or renamed field can never be smuggled in: the length is part of the shape.
 */
const PlanTuple = z.tuple([
  Field, // sessionId
  Field, // callId
  Field, // botId
  Field, // threadId
  Field, // userId
  Field, // spaceId
  Field, // authSessionId
  z.enum(["user", "deployment"]),
  LiveTransportKindSchema,
  z.string().max(35).nullable(), // language
  z.boolean(), // resumed
]);

const Payload = z
  .object({ v: z.literal(TICKET_VERSION), plan: PlanTuple, exp: z.number().int().positive() })
  .strict();

function toTuple(plan: LivePlan): z.infer<typeof PlanTuple> {
  return [
    plan.sessionId,
    plan.callId,
    plan.botId,
    plan.threadId,
    plan.userId,
    plan.spaceId,
    plan.authSessionId,
    plan.funding,
    plan.transport,
    plan.language ?? null,
    plan.resumed,
  ];
}

function fromTuple([
  sessionId,
  callId,
  botId,
  threadId,
  userId,
  spaceId,
  authSessionId,
  funding,
  transport,
  language,
  resumed,
]: z.infer<typeof PlanTuple>): LivePlan {
  return {
    sessionId,
    callId,
    botId,
    threadId,
    userId,
    spaceId,
    authSessionId,
    funding,
    transport,
    ...(language === null ? {} : { language }),
    resumed,
  };
}

const b64url = (data: Uint8Array | string) => Buffer.from(data).toString("base64url");

/**
 * `b64url(JSON{v, plan, exp}).b64url(HMAC-SHA256)`. Stateless, so any API instance redeems it;
 * single use is the session lease's job, not the codec's. Never logged or echoed.
 */
export function createLiveTicketCodec(secret: Uint8Array | string): LiveTicketCodec {
  const mac = (payload: string) => createHmac("sha256", secret).update(payload).digest();
  return {
    sign(plan, nowMs = Date.now()) {
      const exp = nowMs + LIVE_RELAY_TICKET_TTL_SECONDS * 1000;
      const payload = b64url(JSON.stringify({ v: TICKET_VERSION, plan: toTuple(plan), exp }));
      const ticket = `${payload}.${b64url(mac(payload))}`;
      if (ticket.length > MAX_TICKET_CHARS)
        throw new RangeError("The relay ticket is longer than a start result may carry.");
      return { ticket, expiresAt: new Date(exp).toISOString() };
    },
    verify(ticket, nowMs = Date.now()) {
      if (ticket.length > MAX_TICKET_CHARS) return null;
      const [payload, signature, ...rest] = ticket.split(".");
      if (!payload || !signature || rest.length) return null;
      const expected = mac(payload);
      const supplied = Buffer.from(signature, "base64url");
      // Compared in constant time; a length difference reveals only what the format already does.
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
      let decoded: unknown;
      try {
        decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
      } catch {
        return null;
      }
      const parsed = Payload.safeParse(decoded);
      if (!parsed.success || nowMs >= parsed.data.exp) return null;
      return fromTuple(parsed.data.plan);
    },
  };
}
