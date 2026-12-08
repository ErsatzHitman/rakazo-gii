import type { LiveClientAnswer, RealtimeFanout } from "@rakazo/adapter-kit";
import type { LiveClientEvent, LiveEndReason } from "@rakazo/contracts";
import { LIVE_RELAY_TICKET_TTL_SECONDS, LiveClientEventSchema } from "@rakazo/contracts";
import { anySignal, retry } from "@rakazo/core";
import type { HeldLease, PrismaClient } from "@rakazo/db";
import { LeaseHeldError, withLease } from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import * as z from "zod";
import { LiveBusyError, LiveTicketReusedError } from "./live-errors.js";
import type { LiveFanoutMessage, LivePlan } from "./live-seams.js";
import { liveVoiceTopic } from "./live-seams.js";

/** A member has one live call at a time: the lease holds it, and renews while the call runs. */
export const liveUserLeaseKey = (userId: string) => `live-voice:${userId}`;
/** A relay ticket works once across instances: the session's lease is its redemption. */
export const liveSessionLeaseKey = (sessionId: string) => `live-session:${sessionId}`;

const LEASE_TTL_MS = 30_000;
const SUPERSEDE_ATTEMPTS = 20;
const SUPERSEDE_DELAY_MS = 250;
/** A ticket is remembered here a little past its life, so a replay on this instance is refused. */
const TICKET_MEMORY_MS = (LIVE_RELAY_TICKET_TTL_SECONDS + 30) * 1000;

const FanoutMessage = z.discriminatedUnion("type", [
  z.object({
    v: z.literal(1),
    type: z.literal("event"),
    sessionId: z.string().min(1),
    event: LiveClientEventSchema,
  }),
  z.object({
    v: z.literal(1),
    type: z.literal("end"),
    sessionId: z.string().min(1),
    reason: z.enum(["user", "superseded", "abandoned"]),
  }),
  z.object({ v: z.literal(1), type: z.literal("sync"), sessionId: z.string().min(1) }),
]);

/** A message from this topic, or undefined for anything that is not one (the fanout's catch-up is empty). */
export function parseFanoutMessage(payload: string): LiveFanoutMessage | undefined {
  try {
    const parsed = FanoutMessage.safeParse(JSON.parse(payload));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export function publishFanout(
  realtime: RealtimeFanout,
  userId: string,
  message: LiveFanoutMessage,
): Promise<void> {
  return realtime.publish(liveVoiceTopic(userId), JSON.stringify(message));
}

/** Messages on a member's live topic as they arrive; the returned function stops listening. */
export function subscribeFanout(
  realtime: RealtimeFanout,
  userId: string,
  onMessage: (message: LiveFanoutMessage) => void,
): Promise<() => Promise<void>> {
  return realtime.subscribe(liveVoiceTopic(userId), (payload) => {
    const message = parseFanoutMessage(payload);
    if (message) onMessage(message);
  });
}

/**
 * One call's events for a client that reads them over the RPC stream. It ends with the call's
 * `ended` event, when the caller stops, or when the subscription fails. The call may have been
 * ready before this started listening, so once subscribed it asks the instance that runs the call
 * (over the same topic, whichever instance that is) to repeat what it is ready for.
 */
export async function* followLiveEvents(
  realtime: RealtimeFanout,
  userId: string,
  sessionId: string,
  signal: AbortSignal,
): AsyncGenerator<LiveClientEvent> {
  const pending: LiveClientEvent[] = [];
  let wake: (() => void) | undefined;
  const unsubscribe = await subscribeFanout(realtime, userId, (message) => {
    if (message.type !== "event" || message.sessionId !== sessionId) return;
    pending.push(message.event);
    wake?.();
  });
  const stop = () => wake?.();
  signal.addEventListener("abort", stop, { once: true });
  try {
    await bestEffort(
      "ask a live call to repeat its state",
      publishFanout(realtime, userId, { v: 1, type: "sync", sessionId }),
    );
    while (!signal.aborted) {
      const event = pending.shift();
      if (!event) {
        await new Promise<void>((resolve) => {
          wake = resolve;
          // An event or an abort may land between the check and the wait.
          if (pending.length > 0 || signal.aborted) resolve();
        });
        wake = undefined;
        continue;
      }
      yield event;
      if (event.type === "ended") return;
    }
  } finally {
    signal.removeEventListener("abort", stop);
    await bestEffort("stop following a live call", unsubscribe());
  }
}

/** What the rest of the process can do to a running call. */
export interface LiveSessionHandle {
  readonly plan: LivePlan;
  /** Idempotent: ends the call wherever it is, including while its provider is still opening. */
  close(reason: LiveEndReason): Promise<void>;
}

/** The calls this process runs, and the relay tickets it has seen. */
export class LiveRegistry {
  private readonly sessions = new Map<string, LiveSessionHandle>();
  private readonly tickets = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  add(handle: LiveSessionHandle): () => void {
    this.sessions.set(handle.plan.sessionId, handle);
    return () => {
      if (this.sessions.get(handle.plan.sessionId) === handle)
        this.sessions.delete(handle.plan.sessionId);
    };
  }

  get(sessionId: string): LiveSessionHandle | undefined {
    return this.sessions.get(sessionId);
  }

  all(): LiveSessionHandle[] {
    return [...this.sessions.values()];
  }

  /** False for a ticket this instance already took; the session lease covers the other instances. */
  takeTicket(sessionId: string): boolean {
    const at = this.now();
    for (const [id, until] of this.tickets) {
      if (until > at) break;
      this.tickets.delete(id);
    }
    if (this.tickets.has(sessionId)) return false;
    this.tickets.set(sessionId, at + TICKET_MEMORY_MS);
    return true;
  }
}

/**
 * Runs `work` as the member's only live call. A start that finds another call asks it to end
 * (wherever it runs) and tries again for a few seconds; the lease renews while the work runs and
 * its signal aborts when the lease is lost.
 */
export function holdUserSession<T>(
  prisma: PrismaClient,
  realtime: RealtimeFanout,
  plan: Pick<LivePlan, "userId">,
  signal: AbortSignal,
  work: (lease: HeldLease) => Promise<T>,
): Promise<T> {
  return retry(
    () => withLease(prisma, liveUserLeaseKey(plan.userId), { ttlMs: LEASE_TTL_MS, signal }, work),
    {
      attempts: SUPERSEDE_ATTEMPTS,
      delayMs: SUPERSEDE_DELAY_MS,
      retryable: (error) => error instanceof LeaseHeldError,
      signal,
      onRetry: () =>
        void bestEffort(
          "end the member's other live call",
          publishFanout(realtime, plan.userId, {
            v: 1,
            type: "end",
            reason: "superseded",
            sessionId: "*",
          }),
        ),
    },
  );
}

export interface HeldSession {
  /** The provider's answer, once the call is open; rejects when it could not be started. */
  answer: Promise<LiveClientAnswer>;
  /** Settles when the call has ended and its leases are released. Never rejects. */
  ended: Promise<void>;
}

/**
 * The call's lifetime: its ticket's lease, then the member's lease, around `work`. The work
 * hands back the client's answer once the provider is open and returns when the call is over.
 */
export function runHeldSession(options: {
  prisma: PrismaClient;
  realtime: RealtimeFanout;
  plan: LivePlan;
  signal: AbortSignal;
  work(context: { signal: AbortSignal; answer(answer: LiveClientAnswer): void }): Promise<void>;
}): HeldSession {
  const { prisma, realtime, plan, signal, work } = options;
  let resolveAnswer!: (answer: LiveClientAnswer) => void;
  let rejectAnswer!: (error: unknown) => void;
  const answer = new Promise<LiveClientAnswer>((resolve, reject) => {
    resolveAnswer = resolve;
    rejectAnswer = reject;
  });
  const sessionKey = liveSessionLeaseKey(plan.sessionId);
  const ended = withLease(prisma, sessionKey, { ttlMs: LEASE_TTL_MS, signal }, (ticket) =>
    holdUserSession(prisma, realtime, plan, anySignal([signal, ticket.signal]), (lease) =>
      work({ signal: lease.signal, answer: resolveAnswer }),
    ),
  )
    .then(
      () => rejectAnswer(new Error("The live call ended before it answered.")),
      (error: unknown) => {
        if (error instanceof LeaseHeldError) {
          rejectAnswer(
            error.key === sessionKey ? new LiveTicketReusedError() : new LiveBusyError(),
          );
          return;
        }
        rejectAnswer(error);
        if (!(error instanceof Error && error.name === "LeaseLostError"))
          getLogger().warn("live call failed", {
            "session.id": plan.sessionId,
            error: error instanceof Error ? error.name : "unknown",
          });
      },
    )
    .then(() => undefined);
  return { answer, ended };
}
