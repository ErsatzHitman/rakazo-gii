import { delegateResultNote, wakeRun } from "@rakazo/adapters";
import type { Actor, DelegateResult, DelegateStatus, ThreadMessage } from "@rakazo/contracts";
import {
  ClientError,
  callClientNonce,
  delegateAction,
  delegateMessageText,
  delegateNonceSuffix,
  liveThreadState,
} from "@rakazo/core";
import { runAsTenant } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import type { RouterDeps } from "../../router.js";
import { sendAsUser } from "../../threads/thread-send.js";
import { threadSnapshot } from "../../threads/thread-snapshot.js";
import { stopThreadRuns } from "../../threads/thread-stop.js";
import type { ThreadTarget } from "../../threads/thread-target.js";
import {
  createLiveRateWindow,
  LIVE_DELEGATES_PER_MINUTE,
  LIVE_MAX_CONSECUTIVE_TRIPS,
  LIVE_STOPS_PER_MINUTE,
} from "./live-limits.js";

/** The statuses after which the orchestrator drops the turns the delegate took. */
const TURNS_USED: ReadonlySet<DelegateStatus> = new Set([
  "started",
  "steered",
  "answered",
  "stopped",
  "nothing_to_stop",
  "needs_screen",
]);

export type BotThreadTarget = Extract<ThreadTarget, { kind: "bot" }>;

/** The thread operations a delegate uses; tests hand in their own. */
export interface DelegateThreadOps {
  snapshot: typeof threadSnapshot;
  send: typeof sendAsUser;
  stop: typeof stopThreadRuns;
}

export interface DelegateRouterOptions {
  deps: RouterDeps;
  actor: Actor;
  target: BotThreadTarget;
  callId: string;
  now?: () => number;
  /** Called once when the session has been refused too often in a row. */
  onAbuse(): void;
  ops?: Partial<DelegateThreadOps>;
}

export interface DelegateRequest {
  /** The provider's call or delegation id: the idempotency key. */
  taskId: string;
  kind: "request" | "stop";
  text: string;
  /** The final transcripts of what the person said since the last delegate. */
  userTranscript?: string;
}

/**
 * Turns what the voice model hands over into what a typed message would do: the same send path,
 * so every gate a typed message passes applies. Requests run one at a time, a minute holds only
 * so many of them, and a request needs something the person said since the voice model was last
 * told anything, so text it was fed cannot start work on its own.
 */
export class DelegateRouter {
  private readonly now: () => number;
  private readonly ops: DelegateThreadOps;
  private readonly delegates = createLiveRateWindow(LIVE_DELEGATES_PER_MINUTE);
  private readonly stops = createLiveRateWindow(LIVE_STOPS_PER_MINUTE);
  private userFinalsSinceInjection = 0;
  private trips = 0;
  private abused = false;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: DelegateRouterOptions) {
    this.now = options.now ?? Date.now;
    this.ops = {
      snapshot: threadSnapshot,
      send: sendAsUser,
      stop: stopThreadRuns,
      ...options.ops,
    };
  }

  /** The person finished a turn. */
  noteUserFinal(): void {
    this.userFinalsSinceInjection += 1;
  }

  /** The voice model was just told something (spoken or silent) that the person did not say. */
  noteInjection(): void {
    this.userFinalsSinceInjection = 0;
  }

  handle(request: DelegateRequest): Promise<DelegateResult> {
    const result = this.tail.then(async () => {
      const heard = this.userFinalsSinceInjection;
      const done = await (request.kind === "stop" ? this.stop() : this.request(request));
      // The turns a delegate used are gone: the next one needs something the person says anew.
      if (TURNS_USED.has(done.status)) {
        this.userFinalsSinceInjection = Math.max(0, this.userFinalsSinceInjection - heard);
      }
      return done;
    });
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async stop(): Promise<DelegateResult> {
    if (!this.stops.take(this.now())) return this.refuse();
    const { deps, actor, target } = this.options;
    const snapshot = await this.asActor(() => this.ops.snapshot(deps, target, actor.userId));
    if (liveThreadState(snapshot).work === "idle") return result("nothing_to_stop");
    await this.asActor(() => this.ops.stop(deps, actor, target));
    return result("stopped");
  }

  private async request(request: DelegateRequest): Promise<DelegateResult> {
    const { deps, actor, target, callId } = this.options;
    const text = request.text.trim();
    if (!text) return result("unclear");
    if (!this.delegates.take(this.now())) return this.refuse();
    this.trips = 0;
    if (this.userFinalsSinceInjection === 0) return result("needs_user");

    // A fresh read, row-locked: what the call's own view held may lag the thread.
    const snapshot = await this.asActor(() => this.ops.snapshot(deps, target, actor.userId));
    const transcript = request.userTranscript?.trim();
    const stored = delegateMessageText({
      ...(transcript ? { transcript } : {}),
      request: text,
      ownerTexts: transcript ? [] : ownerTexts(snapshot, actor.userId),
    });
    const action = delegateAction(snapshot, stored ?? text);
    if (action.kind === "needs_screen") return result("needs_screen", action.reason);
    if (stored === undefined) return result("needs_user");

    const clientNonce = callClientNonce(callId, delegateNonceSuffix(request.taskId));
    if (action.kind === "answer") {
      try {
        const answered = await this.asActor(() =>
          deps.events.answerRunInput({
            spaceId: actor.spaceId,
            threadId: target.threadId,
            runId: action.runId,
            messageId: action.messageId,
            answeredByUserId: actor.userId,
            answer: action.answer,
            clientNonce,
          }),
        );
        if (answered) {
          await wakeRun(deps.jobs, action.runId);
          return result("answered");
        }
      } catch (error) {
        // The card became an approval or a secret after the read: that is the person's to do on screen.
        if (error instanceof ClientError && error.code === "ANSWER_ON_SCREEN") {
          return result("needs_screen", "approval");
        }
        throw error;
      }
      // Nothing to answer: this answer was already given (a repeat), or the ask moved on.
      const given = await this.asActor(() =>
        deps.prisma.message.findFirst({
          where: { threadId: target.threadId, clientNonce },
          select: { id: true },
        }),
      );
      return result(given ? "answered" : "busy");
    }
    await this.asActor(() =>
      this.ops.send(deps, actor, { botId: target.botId, text: action.text, clientNonce }),
    );
    return result(action.kind === "send" ? "started" : "steered");
  }

  private refuse(): DelegateResult {
    this.trips += 1;
    getLogger().warn("voice.live.delegate_capped", {
      "call.id": this.options.callId,
      trips: this.trips,
    });
    if (this.trips >= LIVE_MAX_CONSECUTIVE_TRIPS && !this.abused) {
      this.abused = true;
      this.options.onAbuse();
    }
    return result("busy");
  }

  private asActor<T>(work: () => Promise<T>): Promise<T> {
    return runAsTenant(this.options.actor, work);
  }
}

function result(status: DelegateStatus, reason?: string): DelegateResult {
  return { status, note: delegateResultNote(status, reason ? { reason } : undefined) };
}

/** The person's own earlier words in the thread, which a request may name sites from. */
function ownerTexts(
  snapshot: { messages: readonly Pick<ThreadMessage, "role" | "author" | "blocks">[] },
  userId: string,
): string[] {
  return snapshot.messages
    .filter(
      (message) => message.role === "user" && (!message.author || message.author.id === userId),
    )
    .flatMap((message) =>
      message.blocks.flatMap((block) => (block.kind === "text" ? [block.text] : [])),
    );
}
