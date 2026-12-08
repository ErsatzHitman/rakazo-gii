import type { LiveEvent } from "@rakazo/adapter-kit";
import { delegateResultNote } from "@rakazo/adapters";
import type { DelegateResult, LiveClientEvent, LiveEndReason } from "@rakazo/contracts";
import { liveEndRetryable, MAX_LIVE_CAPTION_CHARS } from "@rakazo/contracts";
import type { LiveThreadState } from "@rakazo/core";
import { abortableDelay, anySignal, ClientError, isFarewell } from "@rakazo/core";
import { IsolationError, runAsTenant } from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { SESSION_RECHECK_MS } from "../../routes/shared.js";
import { resolveThreadTarget } from "../../threads/thread-target.js";
import { LIVE_BLOCK_SECONDS } from "../../voice/live-metering.js";
import { stashCallTranscript } from "../end-call.js";
import type { BotThreadTarget, DelegateThreadOps } from "./live-delegate-router.js";
import { DelegateRouter } from "./live-delegate-router.js";
import type { LiveTimer } from "./live-limits.js";
import {
  createLiveTimer,
  extendDueMs,
  LIVE_FAREWELL_WAIT_MS,
  LIVE_TRANSCRIPT_WAIT_MS,
  quietLimitSeconds,
} from "./live-limits.js";
import { NarrationPump } from "./live-narration-pump.js";
import type { LiveMeterHandle, LiveOrchestrator, LiveOrchestratorOptions } from "./live-seams.js";
import { endLiveCall, TranscriptRecorder } from "./live-transcript.js";

/** Replaceable pieces, so a test can run the orchestrator without a database. */
export interface LiveOrchestratorParts {
  resolveTarget?: typeof resolveThreadTarget;
  threadOps?: Partial<DelegateThreadOps>;
  hangUp?: typeof endLiveCall;
  stashTranscript?: typeof stashCallTranscript;
}

export function createLiveOrchestrator(
  options: LiveOrchestratorOptions,
  parts: LiveOrchestratorParts = {},
): LiveOrchestrator {
  return new SessionOrchestrator(options, parts);
}

/** A client item id is at most this long on the wire. */
const CLIENT_ITEM_ID_MAX = 128;
/** A delegate hears the turn the model acted on and this many before it; older talk is the call's own. */
const DELEGATE_TURNS = 3;
/** Playback generations remembered for mapping a client's playback report back to an item. */
const REMEMBERED_GENERATIONS = 16;

type TaskRequested = Extract<LiveEvent, { type: "task.requested" }>;
type MeteredHandle = LiveMeterHandle & { readonly reservedSeconds?: number };

/**
 * One live call's brain. It reads the provider's events and decides what each means: captions and
 * speaking state for the client, delegated work for the thread, narration back to the model, and
 * the limits that end a call. It holds no provider vocabulary; adapters translate before this.
 */
class SessionOrchestrator implements LiveOrchestrator {
  private readonly now: () => number;
  private readonly startedAt: number;
  /** Aborts when the call starts to close, which stops everything that waits on it. */
  private readonly over = new AbortController();
  private settle!: (reason: LiveEndReason) => void;
  private readonly finished = new Promise<LiveEndReason>((resolve) => {
    this.settle = resolve;
  });
  private readonly recorder: TranscriptRecorder;
  private readonly timers: LiveTimer[];
  private readonly quiet = createLiveTimer(() => void this.close("idle"));
  private readonly cap = createLiveTimer(() => void this.close("max_length"));
  private readonly extension = createLiveTimer(() => void this.extend());
  private readonly farewellWait = createLiveTimer(() => void this.close("farewell"));
  private closing: Promise<void> | undefined;
  private reason: LiveEndReason | undefined;
  private target: BotThreadTarget | undefined;
  private router: DelegateRouter | undefined;
  private pump: NarrationPump | undefined;
  private ready = false;
  private userSpeaking = false;
  private assistantSpeaking = false;
  private userMuted = false;
  private micMuted = false;
  private thread: LiveThreadState = { work: "idle", secretPending: false, approvalPending: false };
  /** What the person said since the last delegate took it, oldest first. */
  private turns: Array<{ itemId: string; text: string }> = [];
  private readonly finals = new Set<string>();
  private readonly finalWaiters = new Map<string, () => void>();
  private farewell: { assistantSpoke: boolean } | undefined;
  private readonly generationItems = new Map<number, string>();
  private reservedSeconds = LIVE_BLOCK_SECONDS;
  private readonly onAbort = () => void this.close("server_shutdown");

  constructor(
    private readonly options: LiveOrchestratorOptions,
    private readonly parts: LiveOrchestratorParts,
  ) {
    this.now = options.now ?? Date.now;
    this.startedAt = this.now();
    this.recorder = new TranscriptRecorder({ now: this.now });
    this.timers = [this.quiet, this.cap, this.extension, this.farewellWait];
  }

  async run(): Promise<{ reason: LiveEndReason }> {
    void this.consume();
    return { reason: await this.finished };
  }

  close(reason: LiveEndReason): Promise<void> {
    this.closing ??= this.finalize(reason);
    return this.closing;
  }

  setMicMuted(muted: boolean): void {
    this.userMuted = muted;
    this.applyMute();
  }

  reportPlayed(generation: number, playedMs: number): void {
    const itemId = this.generationItems.get(generation);
    if (itemId !== undefined && this.reason === undefined) {
      this.options.session.audio?.reportPlayed(itemId, playedMs);
    }
  }

  writeMic(pcm: Uint8Array): void {
    if (this.reason !== undefined || this.micMuted) return;
    this.options.session.audio?.write(pcm);
  }

  private get meter(): MeteredHandle | undefined {
    return this.options.meter;
  }

  private asActor<T>(work: () => Promise<T>): Promise<T> {
    return runAsTenant(this.options.actor, work);
  }

  private log(message: string, bindings: Record<string, string | number | undefined> = {}) {
    getLogger().info(message, {
      "call.id": this.options.plan.callId,
      "live.session.id": this.options.plan.sessionId,
      ...bindings,
    });
  }

  // Start and the event loop

  private async consume(): Promise<void> {
    try {
      if (!(await this.start())) return;
      for await (const event of this.options.session.events()) this.handle(event);
      void this.close("provider_closed");
    } catch (error) {
      getLogger().error("voice.live.failed", {
        "call.id": this.options.plan.callId,
        code: errorCode(error),
      });
      void this.close("provider_error");
    }
  }

  /** Resolves the call's thread and starts everything that runs beside the event loop. */
  private async start(): Promise<boolean> {
    const { plan, actor, deps, session, signal } = this.options;
    if (signal.aborted) {
      void this.close("server_shutdown");
      return false;
    }
    signal.addEventListener("abort", this.onAbort, { once: true });
    let target: Awaited<ReturnType<typeof resolveThreadTarget>>;
    try {
      const resolve = this.parts.resolveTarget ?? resolveThreadTarget;
      target = await this.asActor(() => resolve(deps.prisma, actor, { botId: plan.botId }));
    } catch (error) {
      void this.close(error instanceof IsolationError ? "signed_out" : "provider_error");
      return false;
    }
    if (target.kind !== "bot") {
      void this.close("signed_out");
      return false;
    }
    this.target = target;
    if (this.reason !== undefined) return false;

    this.router = new DelegateRouter({
      deps,
      actor,
      target,
      callId: plan.callId,
      now: this.now,
      onAbuse: () => void this.close("quota"),
      ...(this.parts.threadOps ? { ops: this.parts.threadOps } : {}),
    });
    const pump = new NarrationPump({
      deps,
      actor,
      target,
      callId: plan.callId,
      session,
      signal: this.over.signal,
      now: this.now,
      onInjected: () => this.router?.noteInjection(),
      onFarewell: () => this.armFarewell(),
      onState: (state) => this.onThreadState(state),
      ...(this.parts.threadOps?.snapshot ? { snapshot: this.parts.threadOps.snapshot } : {}),
    });
    this.pump = pump;
    pump.run().catch((error: unknown) => {
      if (this.over.signal.aborted) return;
      getLogger().error("voice.live.follow_failed", {
        "call.id": plan.callId,
        code: errorCode(error),
      });
      void this.close("provider_error");
    });

    session.audio?.onAudio(({ pcm, itemId, generation }) => {
      this.rememberGeneration(generation, itemId);
      this.options.sink.audio(pcm, generation);
    });
    if (this.meter) {
      this.reservedSeconds = this.meter.reservedSeconds ?? this.reservedSeconds;
      const meter = this.meter;
      await bestEffort(
        "record the live provider session",
        this.asActor(() => meter.opened(session.providerSessionId)),
      );
      this.extension.arm(extendDueMs(this.reservedSeconds));
    }
    this.cap.arm(this.options.limits.maxSessionSeconds * 1000);
    this.touch();
    void this.recheckAuthorization();
    return true;
  }

  private handle(event: LiveEvent): void {
    if (event.type === "session.closed") {
      void this.close(closedReason(event.reason));
      return;
    }
    if (this.reason !== undefined) return;
    const { sink } = this.options;
    switch (event.type) {
      case "session.ready":
        if (this.ready) return;
        this.ready = true;
        sink.emit({ type: "ready" });
        return;
      case "user.speech":
        this.userSpeaking = event.speaking;
        if (event.speaking) this.cancelFarewell();
        this.speechChanged("user", event.speaking);
        return;
      case "assistant.speech":
        this.assistantSpeaking = event.speaking;
        if (this.farewell) {
          if (event.speaking) this.farewell.assistantSpoke = true;
          else if (this.farewell.assistantSpoke) void this.close("farewell");
        }
        this.speechChanged("assistant", event.speaking);
        return;
      case "transcript":
        this.transcript(event);
        return;
      case "assistant.interrupted":
        sink.emit({ type: "interrupted", itemId: clientItemId(event.itemId) });
        sink.flush(event.generation, clientItemId(event.itemId));
        this.pump?.hush();
        return;
      case "task.requested":
        void this.delegate(event);
        return;
      case "usage.updated":
        // The session keeps the provider's cumulative snapshot; closing reads it once.
        return;
      case "notice":
        sink.emit({ type: "notice", code: event.code });
        return;
      case "error":
        if (event.fatal) void this.close(event.code === "quota" ? "quota" : "provider_error");
        else sink.emit(noticeFor(event.code));
        return;
    }
  }

  // Speech, captions, transcript

  private speechChanged(who: "user" | "assistant", speaking: boolean): void {
    this.options.sink.emit({ type: "speaking", who, speaking });
    this.pump?.setSpeech({ user: this.userSpeaking, assistant: this.assistantSpeaking });
    this.touch();
  }

  private transcript(event: Extract<LiveEvent, { type: "transcript" }>): void {
    // A code is being asked for on screen: nothing said now is shown, kept or acted on.
    if (this.thread.secretPending) return;
    const key = `${event.role}:${event.itemId}`;
    // An item that already ended gets no more text.
    if (this.finals.has(key)) return;
    const text = event.text.trim();
    if (text) {
      this.options.sink.emit({
        type: "caption",
        role: event.role,
        itemId: clientItemId(event.itemId),
        text: captionTail(text),
        final: event.final,
      });
    }
    this.touch();
    if (!event.final) return;
    this.finals.add(key);
    this.recorder.final(event.role, event.itemId, text);
    if (event.role !== "user" || !text) return;
    this.turns.push({ itemId: event.itemId, text });
    this.router?.noteUserFinal();
    this.finalWaiters.get(event.itemId)?.();
    if (isFarewell(text)) this.armFarewell();
  }

  // Delegation

  private async delegate(event: TaskRequested): Promise<void> {
    const router = this.router;
    if (!router) return;
    // The model can call before the transcript of what it heard has landed.
    if (event.kind === "request" && event.userItemId) await this.userFinal(event.userItemId);
    if (this.reason !== undefined) return;
    const taken = this.takeRecentTurns(event.kind === "request" ? event.userItemId : undefined);
    let result: DelegateResult;
    try {
      result = await router.handle({
        taskId: event.taskId,
        kind: event.kind,
        text: event.text,
        ...(event.kind === "request" && taken.length > 0
          ? { userTranscript: taken.map((turn) => turn.text).join(" ") }
          : {}),
      });
    } catch (error) {
      getLogger().error("voice.live.delegate_failed", {
        "call.id": this.options.plan.callId,
        code: errorCode(error),
      });
      result = { status: "busy", note: delegateResultNote("busy") };
    }
    this.spent(taken, result.status);
    this.touch();
    if (this.reason !== undefined) return;
    await bestEffort(
      "answer the live voice model",
      this.options.session.send({ type: "task.ack", taskId: event.taskId, result }),
    );
    if (["started", "steered", "answered"].includes(result.status)) this.pump?.noteDelegateAck();
  }

  /**
   * The turns the request is about: the one the model acted on (the latest when it named none) and
   * the few before it. Older talk was never handed over and is forgotten, so a request after a long
   * chat is not buried under it.
   */
  private takeRecentTurns(userItemId: string | undefined): Array<{ itemId: string; text: string }> {
    const at = userItemId ? this.turns.findIndex((turn) => turn.itemId === userItemId) : -1;
    const end = at === -1 ? this.turns.length : at + 1;
    this.turns = this.turns.slice(Math.max(0, end - DELEGATE_TURNS));
    return this.turns.slice(0, Math.min(end, DELEGATE_TURNS));
  }

  /** Turns a delegate used are not offered to the next one; those it stored in the thread are not kept twice. */
  private spent(taken: ReadonlyArray<{ itemId: string }>, status: DelegateResult["status"]): void {
    if (["needs_user", "unclear", "busy"].includes(status)) return;
    const gone = new Set(taken.map((turn) => turn.itemId));
    this.turns = this.turns.filter((turn) => !gone.has(turn.itemId));
    if (["started", "steered", "answered"].includes(status)) this.recorder.omit([...gone]);
  }

  /** Waits a moment for the final transcript of one user item. */
  private async userFinal(itemId: string): Promise<void> {
    if (this.finals.has(`user:${itemId}`)) return;
    const arrived = new Promise<void>((resolve) => this.finalWaiters.set(itemId, resolve));
    const giveUp = new AbortController();
    await Promise.race([
      arrived,
      abortableDelay(LIVE_TRANSCRIPT_WAIT_MS, anySignal([this.over.signal, giveUp.signal])),
    ]);
    giveUp.abort();
    this.finalWaiters.delete(itemId);
  }

  // Thread state, mute, timers

  private onThreadState(state: LiveThreadState): void {
    const before = this.thread;
    this.thread = state;
    this.recorder.setSecretPending(state.secretPending);
    if (state.secretPending !== before.secretPending) this.applyMute();
    if (state.work !== before.work) this.touch();
  }

  /** The microphone is closed while the person mutes it, and while a code is asked for on screen. */
  private applyMute(): void {
    const muted = this.userMuted || this.thread.secretPending;
    if (muted === this.micMuted || this.reason !== undefined) return;
    this.micMuted = muted;
    void bestEffort(
      "mute the live microphone",
      this.options.session.send({ type: "mic.mute", muted }),
    );
  }

  /** Something happened on the call: the quiet wait starts over, unless someone is talking. */
  private touch(): void {
    if (this.reason !== undefined) return;
    if (this.userSpeaking || this.assistantSpeaking) {
      this.quiet.cancel();
      return;
    }
    const seconds = quietLimitSeconds(this.options.limits, this.thread.work !== "idle");
    this.quiet.arm(seconds * 1000);
  }

  private armFarewell(): void {
    this.farewell = { assistantSpoke: false };
    this.farewellWait.arm(LIVE_FAREWELL_WAIT_MS);
  }

  private cancelFarewell(): void {
    this.farewell = undefined;
    this.farewellWait.cancel();
  }

  private async extend(): Promise<void> {
    const meter = this.meter;
    if (!meter || this.reason !== undefined) return;
    try {
      if (!(await this.asActor(() => meter.extend()))) {
        void this.close("quota");
        return;
      }
    } catch (error) {
      getLogger().error("voice.live.extend_failed", {
        "call.id": this.options.plan.callId,
        code: errorCode(error),
      });
      void this.close("provider_error");
      return;
    }
    this.reservedSeconds = meter.reservedSeconds ?? this.reservedSeconds + LIVE_BLOCK_SECONDS;
    const elapsedMs = this.now() - this.startedAt;
    this.extension.arm(Math.max(0, extendDueMs(this.reservedSeconds) - elapsedMs));
  }

  /** Signing out, leaving the Space or archiving the bot ends the call within one check. */
  private async recheckAuthorization(): Promise<void> {
    const { signal } = this.over;
    while (!signal.aborted) {
      await abortableDelay(SESSION_RECHECK_MS, signal);
      if (signal.aborted) return;
      try {
        if (!(await this.asActor(() => this.options.stillAuthorized()))) {
          void this.close("signed_out");
          return;
        }
      } catch (error) {
        // A failed check keeps the call until the next one.
        getLogger().warn("voice.live.recheck_failed", {
          "call.id": this.options.plan.callId,
          code: errorCode(error),
        });
      }
    }
  }

  private rememberGeneration(generation: number, itemId: string): void {
    this.generationItems.delete(generation);
    this.generationItems.set(generation, itemId);
    if (this.generationItems.size > REMEMBERED_GENERATIONS) {
      const oldest = this.generationItems.keys().next();
      if (!oldest.done) this.generationItems.delete(oldest.value);
    }
  }

  // Closing

  private async finalize(reason: LiveEndReason): Promise<void> {
    const { plan, actor, deps, session, sink, signal } = this.options;
    this.reason = reason;
    signal.removeEventListener("abort", this.onAbort);
    for (const timer of this.timers) timer.cancel();
    this.over.abort();
    try {
      const usage = await session.close(providerCloseReason(reason));
      const seconds = Math.max(0, Math.round((this.now() - this.startedAt) / 1000));
      const meter = this.meter;
      if (meter) {
        await bestEffort(
          "settle the live meter",
          this.asActor(() => meter.settle(usage, seconds)),
        );
      }
      const target = this.target;
      // A call the client may resume is not over: its hang-up waits for the call's real end, and
      // what was said so far waits in the thread for whichever instance runs the resumed session.
      if (target && liveEndRetryable(reason)) {
        await bestEffort(
          "keep the live call's turns for its resume",
          this.asActor(() =>
            (this.parts.stashTranscript ?? stashCallTranscript)(deps, actor, target, {
              callId: plan.callId,
              transcript: this.recorder.entries(),
            }),
          ),
        );
      } else if (target) {
        await bestEffort(
          "file the live call hang-up",
          this.asActor(() =>
            (this.parts.hangUp ?? endLiveCall)(deps, actor, target, {
              callId: plan.callId,
              durationSeconds: seconds,
              recorder: this.recorder,
            }),
          ),
        );
      }
      this.log("voice.live.ended", { reason, seconds });
    } finally {
      sink.emit({ type: "ended", reason });
      this.settle(reason);
    }
  }
}

function closedReason(
  reason: Extract<LiveEvent, { type: "session.closed" }>["reason"],
): LiveEndReason {
  switch (reason) {
    case "client":
      return "hangup";
    case "idle":
      return "idle";
    case "limit":
      return "max_length";
    case "shutdown":
      return "server_shutdown";
    case "provider":
      return "provider_closed";
    case "error":
      return "provider_error";
  }
}

function providerCloseReason(reason: LiveEndReason): "client" | "idle" | "limit" | "shutdown" {
  switch (reason) {
    case "idle":
      return "idle";
    case "max_length":
      return "limit";
    case "server_shutdown":
      return "shutdown";
    default:
      return "client";
  }
}

function noticeFor(code: string): LiveClientEvent {
  return { type: "notice", code: code === "rate_limited" ? "rate_limited" : "provider" };
}

function clientItemId(itemId: string): string {
  return itemId.length <= CLIENT_ITEM_ID_MAX ? itemId : itemId.slice(0, CLIENT_ITEM_ID_MAX);
}

/** The last `MAX_LIVE_CAPTION_CHARS` of an item's text, never starting inside a surrogate pair. */
function captionTail(text: string): string {
  if (text.length <= MAX_LIVE_CAPTION_CHARS) return text;
  let start = text.length - MAX_LIVE_CAPTION_CHARS;
  const unit = text.charCodeAt(start);
  if (unit >= 0xdc00 && unit <= 0xdfff) start += 1;
  return text.slice(start);
}

function errorCode(error: unknown): string {
  if (error instanceof ClientError) return error.code;
  return error instanceof Error ? error.name : "unknown";
}
