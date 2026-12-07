import { createHmac } from "node:crypto";
import { LIVE_RELAY_TICKET_TTL_SECONDS } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import type { LivePlan } from "../live/live-seams.js";
import { createLiveTicketCodec, liveRelayTicketSecret } from "./ticket.js";

const plan: LivePlan = {
  sessionId: "session-0001",
  callId: "call-0001",
  botId: "bot-0001",
  threadId: "thread-0001",
  userId: "user-0001",
  spaceId: "space-0001",
  authSessionId: "auth-session-0001",
  funding: "deployment",
  transport: "websocket",
  language: "en-US",
  resumed: false,
};
const secret = liveRelayTicketSecret("test-encryption-key-test-encryption-key");
const codec = createLiveTicketCodec(secret);
const NOW = Date.UTC(2027, 0, 1);
const TTL_MS = LIVE_RELAY_TICKET_TTL_SECONDS * 1000;

const b64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");
/** A ticket with the right signature over any payload, as someone holding the secret would make. */
function forge(payload: unknown, key: string = secret) {
  const body = b64url(JSON.stringify(payload));
  return `${body}.${b64url(createHmac("sha256", key).update(body).digest())}`;
}
const tuple = (overrides: Partial<Record<number, unknown>> = {}) =>
  [
    plan.sessionId,
    plan.callId,
    plan.botId,
    plan.threadId,
    plan.userId,
    plan.spaceId,
    plan.authSessionId,
    plan.funding,
    plan.transport,
    plan.language,
    plan.resumed,
  ].map((value, index) => (index in overrides ? overrides[index] : value));

describe("live relay ticket", () => {
  it("round-trips the plan and reports when it expires", () => {
    const { ticket, expiresAt } = codec.sign(plan, NOW);
    expect(expiresAt).toBe(new Date(NOW + TTL_MS).toISOString());
    expect(codec.verify(ticket, NOW)).toEqual(plan);
  });

  it("round-trips a plan without a language", () => {
    const { language: _language, ...bare } = plan;
    expect(codec.verify(codec.sign(bare, NOW).ticket, NOW)).toEqual(bare);
  });

  it("fits what a start result may carry and stays a valid subprotocol token", () => {
    const { ticket } = codec.sign(plan, NOW);
    expect(ticket.length).toBeLessThanOrEqual(512);
    expect(ticket).toMatch(/^[A-Za-z0-9_.-]+$/);
  });

  it("expires exactly at the TTL", () => {
    const { ticket } = codec.sign(plan, NOW);
    expect(codec.verify(ticket, NOW + TTL_MS - 1)).toEqual(plan);
    expect(codec.verify(ticket, NOW + TTL_MS)).toBeNull();
  });

  it("refuses a changed payload, a changed signature, and another secret", () => {
    const { ticket } = codec.sign(plan, NOW);
    const [payload, signature] = ticket.split(".") as [string, string];
    const moved = JSON.parse(Buffer.from(payload, "base64url").toString());
    moved.plan[4] = "user-0002";
    expect(codec.verify(`${b64url(JSON.stringify(moved))}.${signature}`, NOW)).toBeNull();
    const flipped = `${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`;
    expect(codec.verify(`${payload}.${flipped}`, NOW)).toBeNull();
    expect(codec.verify(`${payload}.${signature.slice(0, 10)}`, NOW)).toBeNull();
    expect(createLiveTicketCodec("another-secret").verify(ticket, NOW)).toBeNull();
  });

  it("refuses malformed tickets", () => {
    for (const ticket of ["", ".", "a.b.c", "not-a-ticket", `${"x".repeat(600)}.y`])
      expect(codec.verify(ticket, NOW)).toBeNull();
    expect(codec.verify(forge("not json at all"), NOW)).toBeNull();
    const body = b64url("{not json");
    const signed = `${body}.${b64url(createHmac("sha256", secret).update(body).digest())}`;
    expect(codec.verify(signed, NOW)).toBeNull();
  });

  it("refuses a correctly signed ticket of another version or shape", () => {
    const exp = NOW + TTL_MS;
    expect(codec.verify(forge({ v: 1, plan: tuple(), exp }), NOW)).toEqual(plan);
    expect(codec.verify(forge({ v: 2, plan: tuple(), exp }), NOW)).toBeNull();
    expect(codec.verify(forge({ v: 1, plan: tuple(), exp, extra: true }), NOW)).toBeNull();
    // A plan written as an object, or with a key this version does not know, never verifies.
    expect(codec.verify(forge({ v: 1, plan, exp }), NOW)).toBeNull();
    expect(codec.verify(forge({ v: 1, plan: [...tuple(), "extra"], exp }), NOW)).toBeNull();
    expect(codec.verify(forge({ v: 1, plan: tuple().slice(0, -1), exp }), NOW)).toBeNull();
    expect(
      codec.verify(forge({ v: 1, plan: tuple({ 8: "carrier-pigeon" }), exp }), NOW),
    ).toBeNull();
    expect(codec.verify(forge({ v: 1, plan: tuple({ 7: "someone-else" }), exp }), NOW)).toBeNull();
  });

  it("refuses a plan too large to return from a start", () => {
    expect(() =>
      codec.sign({ ...plan, callId: "c".repeat(200), sessionId: "s".repeat(200) }, NOW),
    ).toThrow(RangeError);
  });

  it("derives a different secret per key and purpose", () => {
    expect(liveRelayTicketSecret("key-one")).not.toBe(liveRelayTicketSecret("key-two"));
    expect(liveRelayTicketSecret("key-one")).toBe(liveRelayTicketSecret("key-one"));
  });
});
