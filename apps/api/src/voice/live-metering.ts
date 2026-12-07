import type { JobPublisher, LiveUsage } from "@rakazo/adapter-kit";
import { liveSettleDueAt, liveSettleJob, liveSettleJobKey } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  admitSpeech,
  extendSpeechReservation,
  recordSpeechProviderRequest,
  remainingSpeechAllowance,
  settleSpeech,
} from "@rakazo/db";
import type { LiveMeter, LiveMeterHandle, LivePrice } from "../calls/live/live-seams.js";

/** Seconds one reservation covers; a call extends by another block when the last one runs low. */
export const LIVE_BLOCK_SECONDS = 120;
/** The orchestrator extends when this many seconds of the reservation remain. */
export const LIVE_EXTEND_REMAINING_SECONDS = 20;
/**
 * A token-priced model reports no seconds, so a block is reserved at a ceiling of what a second
 * of two-way audio can use. The settled cost stays unresolved, so the reservation is what counts.
 */
export const LIVE_TOKENS_PER_SECOND_CEILING = 60;

type LiveMeterJobs = Pick<JobPublisher, "enqueue" | "enqueueIn" | "cancel">;

export interface LiveMeterDeps {
  prisma: PrismaClient;
  jobs: LiveMeterJobs;
  now?: () => number;
}

/** A handle also says how much of the call is reserved, so the orchestrator knows when to extend. */
export interface MeteredLiveSession extends LiveMeterHandle {
  readonly reservedSeconds: number;
}

/** Whole micros one block costs at the dearer of the two rates; undefined for a price that cannot meter. */
export function liveBlockMicros(price: LivePrice): number | undefined {
  const rate = Math.max(price.microsPerUnit, price.standbyMicrosPerUnit ?? 0);
  const perSecond = price.unit === "tokens" ? rate * LIVE_TOKENS_PER_SECOND_CEILING : rate;
  const micros = Math.ceil(perSecond * price.blockSeconds);
  return price.model &&
    price.blockSeconds > 0 &&
    Number.isFinite(micros) &&
    price.microsPerUnit > 0 &&
    micros > 0 &&
    Number.isSafeInteger(micros)
    ? micros
    : undefined;
}

/**
 * The seconds a call is charged: what the provider says it ran, with standby seconds weighted by
 * their own rate, or else the wall clock plus the provider's startup. A call that never opened a
 * provider session ran for nothing.
 */
function billedSeconds(
  price: LivePrice,
  usage: LiveUsage | undefined,
  elapsedSeconds: number,
  opened: boolean,
): number {
  if (usage) {
    const { activeSeconds, pausedSeconds } = usage;
    if (activeSeconds !== undefined && pausedSeconds !== undefined && price.standbyMicrosPerUnit)
      return activeSeconds + (pausedSeconds * price.standbyMicrosPerUnit) / price.microsPerUnit;
    return usage.seconds;
  }
  return opened ? Math.max(0, elapsedSeconds) + price.startupSeconds : 0;
}

/**
 * Meters operator-funded live calls. A call reserves one block up front, extends block by block
 * under the same allowance lock as admission, and settles once on close. The backup settle job is
 * queued in the reservation's own transaction, so a process that dies still gets settled.
 */
export function createLiveMeter(deps: LiveMeterDeps): LiveMeter {
  const now = deps.now ?? Date.now;
  return {
    async canAdmit(actor, price) {
      const micros = liveBlockMicros(price);
      if (micros === undefined) return false;
      const remaining = await remainingSpeechAllowance(deps.prisma, actor.spaceId);
      return remaining === null || remaining >= BigInt(micros);
    },
    async admit(actor, options) {
      const { price } = options;
      const blockMicros = liveBlockMicros(price);
      if (blockMicros === undefined) throw new Error("Live voice pricing is incomplete.");
      const maxSeconds = Math.ceil(options.maxSeconds);
      const id = await admitSpeech(
        deps.prisma,
        { userId: actor.userId, spaceId: actor.spaceId, callId: options.callId },
        options.provider,
        "live",
        {
          model: price.model,
          unit: price.unit,
          microsPerUnit: price.microsPerUnit,
          maxRequestMicros: blockMicros,
          source: price.source,
          version: price.version,
        },
        (tx, speechCostId) =>
          deps.jobs.enqueueIn(
            tx,
            liveSettleJob(
              { speechCostId, userId: actor.userId, spaceId: actor.spaceId, maxSeconds },
              liveSettleDueAt(maxSeconds, new Date(now())),
            ),
          ),
      );
      return meteredSession(deps, now, actor, id, price, blockMicros, maxSeconds);
    },
  };
}

function meteredSession(
  deps: LiveMeterDeps,
  now: () => number,
  actor: Pick<Actor, "userId" | "spaceId">,
  id: string,
  price: LivePrice,
  blockMicros: number,
  maxSeconds: number,
): MeteredLiveSession {
  let reservedSeconds = price.blockSeconds;
  let providerSessionId: string | undefined;
  let extending: Promise<boolean> | undefined;
  let settled: Promise<void> | undefined;
  const key = liveSettleJobKey(id);

  const settle = async (usage: LiveUsage | undefined, elapsedSeconds: number) => {
    const opened = providerSessionId !== undefined;
    const seconds = billedSeconds(price, usage, elapsedSeconds, opened);
    try {
      await settleSpeech(
        deps.prisma,
        id,
        price.unit === "tokens"
          ? {
              model: price.model,
              unit: "tokens",
              units: (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0),
            }
          : { model: price.model, unit: "seconds", units: seconds },
        providerSessionId,
      );
    } catch (error) {
      // The backup takes over at once rather than at the call's longest length.
      await deps.jobs.enqueue(
        liveSettleJob(
          { speechCostId: id, userId: actor.userId, spaceId: actor.spaceId, maxSeconds },
          new Date(now()),
        ),
      );
      throw error;
    }
    await deps.jobs.cancel(key);
  };

  return {
    id,
    get reservedSeconds() {
      return reservedSeconds;
    },
    extend() {
      // One extension at a time: two callers must not each reserve a block for one gap.
      extending ??= extendSpeechReservation(deps.prisma, id, blockMicros)
        .then((extended) => {
          if (extended) reservedSeconds += price.blockSeconds;
          return extended;
        })
        .finally(() => {
          extending = undefined;
        });
      return extending;
    },
    async opened(sessionId) {
      providerSessionId = sessionId;
      await recordSpeechProviderRequest(deps.prisma, id, sessionId);
    },
    settle(usage, elapsedSeconds) {
      // A second call after a settle that worked does nothing; after one that failed, it tries again.
      settled ??= settle(usage, elapsedSeconds).catch((error: unknown) => {
        settled = undefined;
        throw error;
      });
      return settled;
    },
  };
}
