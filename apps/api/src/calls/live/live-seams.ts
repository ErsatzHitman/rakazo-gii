import type { LiveClientSink, LiveSession, LiveUsage } from "@rakazo/adapter-kit";
import type { Actor, LiveClientEvent, LiveEndReason, LiveTransportKind } from "@rakazo/contracts";
import type { RouterDeps } from "../../router.js";

export const liveVoiceTopic = (userId: string): string => `live-voice:${userId}`;

/** Payloads on the user's fanout topic (events are bounded; a NOTIFY must stay under 7,900 bytes). */
export type LiveFanoutMessage =
  | { v: 1; type: "event"; sessionId: string; event: LiveClientEvent }
  /** sessionId "*" = every session of the user. */
  | { v: 1; type: "end"; sessionId: string; reason: "user" | "superseded" | "abandoned" }
  /** A client began following a call: its instance repeats the state a late follower missed. */
  | { v: 1; type: "sync"; sessionId: string };

export interface LivePlan {
  sessionId: string;
  callId: string;
  botId: string;
  threadId: string;
  userId: string;
  spaceId: string;
  authSessionId: string;
  funding: "user" | "deployment";
  transport: LiveTransportKind;
  language?: string;
  resumed: boolean;
}

export interface LiveLimits {
  maxSessionSeconds: number;
  idleTimeoutSeconds: number;
  standbyMaxSeconds: number;
}

/** Stateless HMAC, 30 s TTL, constant-time verify. Implemented in apps/api/src/calls/live-relay/ticket.ts. */
export interface LiveTicketCodec {
  sign(plan: LivePlan, nowMs?: number): { ticket: string; expiresAt: string };
  verify(ticket: string, nowMs?: number): LivePlan | null;
}

export interface LiveRedeemed {
  plan: LivePlan;
  actor: Actor;
}

export interface LivePrice {
  model: string;
  unit: "seconds" | "tokens";
  microsPerUnit: number;
  standbyMicrosPerUnit?: number;
  startupSeconds: number;
  blockSeconds: number;
  source: string;
  version: string;
}

export interface LiveMeterHandle {
  readonly id: string;
  /** Reserves another block; false when the allowance refuses (end the call softly). */
  extend(): Promise<boolean>;
  opened(providerSessionId: string): Promise<void>;
  settle(usage: LiveUsage | undefined, elapsedSeconds: number): Promise<void>;
}

/** User-funded sessions have no meter. Admission runs inside the actor's runAsTenant. */
export interface LiveMeter {
  canAdmit(actor: Actor, price: LivePrice): Promise<boolean>;
  admit(
    actor: Actor,
    options: {
      callId: string;
      sessionId: string;
      provider: string;
      price: LivePrice;
      maxSeconds: number;
    },
  ): Promise<LiveMeterHandle>;
}

export interface LiveOrchestratorOptions {
  plan: LivePlan;
  actor: Actor;
  session: LiveSession;
  sink: LiveClientSink;
  meter?: LiveMeterHandle;
  deps: RouterDeps;
  limits: LiveLimits;
  signal: AbortSignal;
  now?: () => number;
  /** Auth session unexpired, membership, bot unarchived, consent present. Polled on the SESSION_RECHECK_MS pattern. */
  stillAuthorized(): Promise<boolean>;
}

export interface LiveOrchestrator {
  /** Consumes session.events() until the call ends. */
  run(): Promise<{ reason: LiveEndReason }>;
  /** Idempotent: closes the provider session, settles the meter, files the hang-up. */
  close(reason: LiveEndReason): Promise<void>;
  setMicMuted(muted: boolean): void;
  reportPlayed(generation: number, playedMs: number): void;
  /** Websocket mic bridge. */
  writeMic(pcm: Uint8Array): void;
}
