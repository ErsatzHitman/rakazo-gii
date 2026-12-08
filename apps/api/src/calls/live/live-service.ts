import type {
  AdapterContext,
  LiveClientAnswer,
  LiveClientOffer,
  LiveClientSink,
  LiveSession,
  RealtimeFanout,
  RelayPort,
} from "@rakazo/adapter-kit";
import { VoiceAccountError } from "@rakazo/adapter-kit";
import { createLiveVoiceProvider, localDateTime, validateOfferSdp } from "@rakazo/adapters";
import { createLiveRelay } from "@rakazo/adapters/live-relay";
import type {
  Actor,
  LiveClientEvent,
  LiveEndReason,
  LiveStartInput,
  LiveStartResult,
  LiveTransportKind,
  LiveVoiceStatus,
  SettingsScope,
} from "@rakazo/contracts";
import {
  LIVE_RELAY_PATH,
  LiveClientEventSchema,
  USER_DEVICE_CONNECT_PATH,
} from "@rakazo/contracts";
import { anySignal, ClientError, deadlineSignal, newClientId, withAbort } from "@rakazo/core";
import { IsolationError, recordSecurityEvent, runAsTenant } from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { isTrustedOrigin } from "../../auth/trusted-origins.js";
import { assertTeachingSendAllowed } from "../../bots/taught-skills.js";
import type { AppEnv } from "../../env.js";
import type { UpgradeListener } from "../../http/upgrade-router.js";
import { createUpgradeRouter } from "../../http/upgrade-router.js";
import { windowCounter } from "../../http/window-counter.js";
import type { RouterDeps } from "../../router.js";
import { resolveThreadTarget } from "../../threads/thread-target.js";
import { createLiveMeter } from "../../voice/live-metering.js";
import { endCall } from "../end-call.js";
import { createLiveTicketCodec, liveRelayTicketSecret } from "../live-relay/ticket.js";
import { planActor, requireLiveConsent, sessionStillValid, stillAuthorized } from "./live-authz.js";
import {
  buildLiveSessionConfig,
  liveEndUserKey,
  liveEndUserRef,
  loadCallRecap,
} from "./live-config.js";
import {
  LiveCallIdTooLongError,
  LiveProviderRefusedError,
  LiveProviderUnavailableError,
  LiveStartRateLimitedError,
  LiveVoiceUnavailableError,
} from "./live-errors.js";
import { createLiveOrchestrator } from "./live-orchestrator.js";
import type { HeldSession, LiveSessionHandle } from "./live-registry.js";
import {
  followLiveEvents,
  LiveRegistry,
  publishFanout,
  runHeldSession,
  subscribeFanout,
} from "./live-registry.js";
import type {
  LiveMeter,
  LiveMeterHandle,
  LiveOrchestrator,
  LiveOrchestratorOptions,
  LivePlan,
  LiveRedeemed,
  LiveTicketCodec,
} from "./live-seams.js";
import type { LiveTarget, LiveUnavailableReason } from "./live-target.js";
import { choicePrice, choiceTransports, chooseLive, resolveLiveTarget } from "./live-target.js";

/** What a call closes with when another process asks it to end. Abandoned is retryable: no hang-up is filed. */
const LIVE_FANOUT_END_REASON = {
  user: "hangup",
  superseded: "superseded",
  abandoned: "provider_closed",
} as const satisfies Record<string, LiveEndReason>;

/** Calls a member may start in a minute, across their devices. */
const START_LIMIT_PER_MINUTE = 6;
/** Events waiting to be published for one call; past this the live captions simply skip ahead. */
const MAX_PENDING_PUBLISHES = 200;

export interface LiveVoiceServiceOptions {
  /** The router's dependencies; the service is added to them after it is built. */
  deps: RouterDeps;
  realtime: RealtimeFanout;
  meter: LiveMeter;
  tickets: LiveTicketCodec;
  /** Derived from the encryption key with `liveEndUserKey`. */
  endUserKey: string;
  createOrchestrator?: (options: LiveOrchestratorOptions) => LiveOrchestrator;
  now?: () => number;
}

/** What the request that starts a call knows about its caller. */
export interface LiveStartContext {
  /** The sign-in the call belongs to; a call outlives a request but never its sign-in. */
  sessionId: string | undefined;
  signal: AbortSignal | undefined;
}

type Prepared = {
  bot: { name: string; botId: string; threadId: string };
  target: LiveTarget;
};

type Preflight = { prepared: Prepared } | { reason: LiveUnavailableReason };

function openFailure(error: unknown): unknown {
  if (error instanceof VoiceAccountError)
    return new LiveProviderRefusedError(error.message, error.code, { cause: error });
  if (error instanceof ClientError) return error;
  if (error instanceof Error && error.name === "AbortError") return error;
  return new LiveProviderUnavailableError({ cause: error });
}

/**
 * Events for a client that reads them over the RPC stream, in order and bounded. A client that
 * starts following after the call became ready would never hear it, nor who is speaking, so
 * `replay` repeats both.
 */
function fanoutSink(realtime: RealtimeFanout, plan: LivePlan): LiveClientSink & { replay(): void } {
  let tail: Promise<void> = Promise.resolve();
  let pending = 0;
  let ready = false;
  const speaking = { user: false, assistant: false };
  const sink: LiveClientSink & { replay(): void } = {
    emit(event) {
      const parsed = LiveClientEventSchema.safeParse(event);
      if (!parsed.success || pending >= MAX_PENDING_PUBLISHES) return;
      if (parsed.data.type === "ready") ready = true;
      if (parsed.data.type === "speaking") speaking[parsed.data.who] = parsed.data.speaking;
      if (parsed.data.type === "interrupted") speaking.assistant = false;
      if (parsed.data.type === "ended") {
        ready = false;
        speaking.user = false;
        speaking.assistant = false;
      }
      pending += 1;
      tail = tail
        .then(() =>
          bestEffort(
            "publish a live call event",
            publishFanout(realtime, plan.userId, {
              v: 1,
              type: "event",
              sessionId: plan.sessionId,
              event: parsed.data,
            }),
          ),
        )
        .then(() => {
          pending -= 1;
        });
    },
    audio() {},
    flush() {},
    replay() {
      if (!ready) return;
      sink.emit({ type: "ready" });
      for (const who of ["user", "assistant"] as const) {
        if (speaking[who]) sink.emit({ type: "speaking", who, speaking: true });
      }
    },
  };
  return sink;
}

/**
 * Live voice calls: availability, starting, the relay hand-off, ending and shutting down. It
 * decides who may talk, resolves the provider and key on the server, and runs each call inside
 * its own lease; the orchestrator owns what happens during the call.
 */
export class LiveVoiceService {
  private readonly registry: LiveRegistry;
  private readonly shutdown = new AbortController();
  private readonly startCount = windowCounter(60_000);
  private readonly createOrchestrator: (options: LiveOrchestratorOptions) => LiveOrchestrator;
  private readonly now: () => number;

  constructor(private readonly options: LiveVoiceServiceOptions) {
    this.now = options.now ?? Date.now;
    this.registry = new LiveRegistry(this.now);
    this.createOrchestrator = options.createOrchestrator ?? createLiveOrchestrator;
  }

  /** Aborts once the service has drained: the relay refuses sockets from then on. */
  get signal(): AbortSignal {
    return this.shutdown.signal;
  }

  private get deps(): RouterDeps {
    return this.options.deps;
  }

  /** Present only when the member's choice or the deployment can run live; never reads a key. */
  async availability(actor: Actor, scope?: SettingsScope): Promise<LiveVoiceStatus | undefined> {
    const choice = await chooseLive(this.deps, actor, scope);
    if (!choice) return undefined;
    const descriptor = createLiveVoiceProvider(choice.providerId).describe(choice.model.id);
    const transports = choiceTransports(choice, descriptor);
    const price = choicePrice(choice, descriptor);
    const available =
      choice.optedIn &&
      transports.length > 0 &&
      (!price || (await this.options.meter.canAdmit(actor, price)));
    return {
      available,
      funding: choice.funding === "deployment" ? "operator" : "user",
      optedIn: choice.optedIn,
      transports,
      label: choice.model.label,
    };
  }

  /**
   * Everything that can refuse a call before a provider is touched: the bot is the caller's own,
   * a target resolves, the offer is sane, consent is on file and the deployment can afford it.
   */
  private async preflight(
    actor: Actor,
    request: {
      botId: string;
      transports: readonly LiveTransportKind[];
      offerSdp?: string;
      signal?: AbortSignal;
    },
  ): Promise<Preflight> {
    const thread = await resolveThreadTarget(this.deps.prisma, actor, { botId: request.botId });
    if (thread.kind !== "bot") throw new IsolationError();
    await assertTeachingSendAllowed(this.deps.prisma, actor.spaceId, thread.botId);
    const resolved = await resolveLiveTarget(this.deps, actor, {
      transports: request.transports,
      ...(request.signal ? { signal: request.signal } : {}),
    });
    if (!("target" in resolved)) return { reason: resolved.reason };
    const { target } = resolved;
    if (target.transport === "webrtc") validateOfferSdp(request.offerSdp ?? "");
    await requireLiveConsent(this.deps, actor, target.funding);
    if (target.price && !(await this.options.meter.canAdmit(actor, target.price)))
      return { reason: "off" };
    return {
      prepared: {
        bot: { name: thread.bot.name, botId: thread.botId, threadId: thread.threadId },
        target,
      },
    };
  }

  /**
   * Starts a call. A websocket call only gets a ticket: the instance that receives the upgrade
   * opens the provider. A webrtc call opens it here and answers the browser's offer. A call that
   * cannot go live answers `available: false` so the client keeps the turn-based call.
   */
  async start(
    actor: Actor,
    input: LiveStartInput,
    context: LiveStartContext,
  ): Promise<LiveStartResult> {
    if (this.shutdown.signal.aborted) throw new LiveVoiceUnavailableError();
    if (!context.sessionId) throw new ClientError("UNAUTHORIZED", "Unauthorized");
    if (this.startCount(`user:${actor.userId}`) > START_LIMIT_PER_MINUTE)
      throw new LiveStartRateLimitedError();
    const preflight = await this.preflight(actor, {
      botId: input.botId,
      transports: input.transports,
      ...(input.offerSdp === undefined ? {} : { offerSdp: input.offerSdp }),
      ...(context.signal ? { signal: context.signal } : {}),
    });
    if (!("prepared" in preflight)) return { available: false, reason: preflight.reason };
    const { prepared } = preflight;
    const { target } = prepared;
    const plan: LivePlan = {
      sessionId: newClientId(),
      callId: input.callId,
      botId: prepared.bot.botId,
      threadId: prepared.bot.threadId,
      userId: actor.userId,
      spaceId: actor.spaceId,
      authSessionId: context.sessionId,
      funding: target.funding,
      transport: target.transport,
      ...(input.language ? { language: input.language } : {}),
      resumed: input.resumeOf !== undefined,
    };
    if (input.resumeOf) await this.abandon(actor.userId, input.resumeOf, input.callId);
    const maxSeconds = target.limits.maxSessionSeconds;
    if (target.transport === "websocket") {
      try {
        const { ticket, expiresAt } = this.options.tickets.sign(plan);
        return {
          available: true,
          sessionId: plan.sessionId,
          maxSeconds,
          transport: { type: "websocket", path: LIVE_RELAY_PATH, ticket, expiresAt },
        };
      } catch (error) {
        if (error instanceof RangeError) throw new LiveCallIdTooLongError();
        throw error;
      }
    }
    try {
      const held = await this.launch(
        { actor, plan },
        prepared,
        { transport: "webrtc", offerSdp: input.offerSdp ?? "" },
        context.signal ? { requestSignal: context.signal } : {},
      );
      const answer = await held.answer;
      if (answer.transport !== "webrtc") throw new LiveProviderUnavailableError();
      return {
        available: true,
        sessionId: plan.sessionId,
        maxSeconds,
        transport: { type: "webrtc", answerSdp: answer.answerSdp },
      };
    } catch (error) {
      if (error instanceof ClientError && error.kind === "SERVICE_UNAVAILABLE")
        return { available: false, reason: "provider_unavailable" };
      throw error;
    }
  }

  /**
   * The ticket's call, if it is genuine, unused on this instance, and its sign-in and
   * membership still stand. Null for anything else, with no hint why.
   */
  async redeem(ticket: string): Promise<LiveRedeemed | null> {
    const plan = this.options.tickets.verify(ticket, this.now());
    if (!plan || this.shutdown.signal.aborted || !this.registry.takeTicket(plan.sessionId))
      return null;
    const actor = await planActor(this.deps.prisma, plan);
    if (!actor) return null;
    const valid = await runAsTenant(actor, () => sessionStillValid(this.deps, actor, plan));
    return valid ? { actor, plan } : null;
  }

  /** Opens the provider for a planned call and returns what the client needs to connect. */
  async activate(
    redeemed: LiveRedeemed,
    offer: LiveClientOffer,
    relay?: RelayPort,
  ): Promise<LiveClientAnswer> {
    return (await this.begin(redeemed, offer, relay)).answer;
  }

  /** The relay's hand-off: runs the call to its end over the socket. Rejects when it cannot open. */
  async attach(redeemed: LiveRedeemed, port: RelayPort): Promise<void> {
    const held = await this.begin(redeemed, { transport: "websocket" }, port);
    await held.answer;
    await held.ended;
  }

  private async begin(redeemed: LiveRedeemed, offer: LiveClientOffer, relay?: RelayPort) {
    if (this.shutdown.signal.aborted) throw new LiveVoiceUnavailableError();
    const { actor, plan } = redeemed;
    return runAsTenant(actor, async () => {
      const preflight = await this.preflight(actor, {
        botId: plan.botId,
        transports: [plan.transport],
        ...(offer.transport === "webrtc" ? { offerSdp: offer.offerSdp } : {}),
      });
      if (
        !("prepared" in preflight) ||
        preflight.prepared.target.funding !== plan.funding ||
        preflight.prepared.target.transport !== offer.transport
      )
        throw new LiveVoiceUnavailableError();
      return this.launch(redeemed, preflight.prepared, offer, { ...(relay ? { relay } : {}) });
    });
  }

  private launch(
    redeemed: LiveRedeemed,
    prepared: Prepared,
    offer: LiveClientOffer,
    context: { relay?: RelayPort; requestSignal?: AbortSignal },
  ): Promise<HeldSession> {
    const { actor, plan } = redeemed;
    // The call outlives the request that started it, so it keeps the member's tenant itself.
    return runAsTenant(actor, () =>
      runHeldSession({
        prisma: this.deps.prisma,
        realtime: this.options.realtime,
        plan,
        signal: this.shutdown.signal,
        work: (held) => this.runCall({ actor, plan, prepared, offer, ...context, ...held }),
      }),
    );
  }

  /** Everything between taking the leases and the call's end. */
  private async runCall(call: {
    actor: Actor;
    plan: LivePlan;
    prepared: Prepared;
    offer: LiveClientOffer;
    relay?: RelayPort;
    requestSignal?: AbortSignal;
    signal: AbortSignal;
    answer(answer: LiveClientAnswer): void;
  }): Promise<void> {
    const { actor, plan, prepared, offer, relay } = call;
    const { target } = prepared;
    const { realtime, meter: meters } = this.options;
    // A request that goes away while the provider is still opening takes the call with it.
    const opening = new AbortController();
    const abortOpening = () =>
      opening.abort(new DOMException("The live call ended before it opened.", "AbortError"));
    call.requestSignal?.addEventListener("abort", abortOpening, { once: true });
    const signal = anySignal([call.signal, opening.signal]);
    let orchestrator: LiveOrchestrator | undefined;
    const handle: LiveSessionHandle = {
      plan,
      close: async (reason) => {
        if (orchestrator) await orchestrator.close(reason);
        else abortOpening();
      },
    };
    const unregister = this.registry.add(handle);
    relay?.onClose(
      () => void bestEffort("end a live call after its socket closed", handle.close("hangup")),
    );
    const fanout = fanoutSink(realtime, plan);
    let unsubscribe: (() => Promise<void>) | undefined;
    let meter: LiveMeterHandle | undefined;
    let session: LiveSession | undefined;
    let openedAt = this.now();
    try {
      unsubscribe = await subscribeFanout(realtime, plan.userId, (message) => {
        if (message.type === "sync" && message.sessionId === plan.sessionId) fanout.replay();
        if (message.type !== "end") return;
        if (message.sessionId !== plan.sessionId && message.sessionId !== "*") return;
        void bestEffort(
          "end a live call on request",
          handle.close(LIVE_FANOUT_END_REASON[message.reason]),
        );
      });
      if (target.price)
        meter = await meters.admit(actor, {
          callId: plan.callId,
          sessionId: plan.sessionId,
          provider: target.providerId,
          price: target.price,
          maxSeconds: target.limits.maxSessionSeconds,
        });
      const facts = await this.sessionFacts(actor, plan, prepared.bot.name);
      try {
        session = await target.provider.open(
          {
            apiKey: target.apiKey,
            endUserRef: liveEndUserRef(this.options.endUserKey, actor.userId),
            config: buildLiveSessionConfig(target, facts),
            client: offer,
            signal,
          },
          this.adapterContext(actor, plan),
        );
      } catch (error) {
        getLogger().warn("live call could not open", {
          "session.id": plan.sessionId,
          provider: target.providerId,
          error: error instanceof Error ? error.name : "unknown",
        });
        throw openFailure(error);
      }
      openedAt = this.now();
      call.requestSignal?.removeEventListener("abort", abortOpening);
      await meter?.opened(session.providerSessionId);
      orchestrator = this.createOrchestrator({
        plan,
        actor,
        session,
        sink: relay ?? fanout,
        ...(meter ? { meter } : {}),
        deps: this.deps,
        limits: target.limits,
        signal,
        stillAuthorized: stillAuthorized(this.deps, actor, plan),
      });
    } catch (error) {
      call.requestSignal?.removeEventListener("abort", abortOpening);
      const usage = await session?.close("shutdown");
      await bestEffort(
        "settle a live call that did not start",
        meter?.settle(usage, session ? Math.round((this.now() - openedAt) / 1000) : 0),
      );
      unregister();
      await bestEffort("stop listening for live call requests", unsubscribe?.());
      throw error;
    }
    const running = orchestrator;
    signal.addEventListener(
      "abort",
      () => void bestEffort("end a live call", running.close("server_shutdown")),
      { once: true },
    );
    if (relay) {
      relay.onMic((pcm) => running.writeMic(pcm));
      relay.onMute((muted) => running.setMicMuted(muted));
      relay.onPlayback((generation, playedMs) => running.reportPlayed(generation, playedMs));
    }
    call.answer(session.clientAnswer);
    this.record("voice.live.started", plan, { transport: plan.transport, funding: plan.funding });
    let reason: LiveEndReason = "provider_error";
    try {
      reason = (await running.run()).reason;
    } catch (error) {
      getLogger().error("live call failed", {
        "session.id": plan.sessionId,
        error: error instanceof Error ? error.name : "unknown",
      });
    } finally {
      await bestEffort("finish a live call", running.close(reason));
      unregister();
      await bestEffort("stop listening for live call requests", unsubscribe());
      this.record("voice.live.ended", plan, {
        reason,
        durationSeconds: Math.max(0, Math.round((this.now() - openedAt) / 1000)),
      });
    }
  }

  private adapterContext(actor: Actor, plan: LivePlan): AdapterContext {
    return {
      operationId: "voice.live",
      traceId: plan.sessionId,
      spaceId: actor.spaceId,
      userId: actor.userId,
      signal: this.shutdown.signal,
    };
  }

  private record(
    type: "voice.live.started" | "voice.live.ended",
    plan: LivePlan,
    metadata: Record<string, string | number | boolean>,
  ): void {
    void recordSecurityEvent({
      type,
      userId: plan.userId,
      spaceId: plan.spaceId,
      metadata: { sessionId: plan.sessionId, callId: plan.callId, botId: plan.botId, ...metadata },
    });
  }

  private async sessionFacts(actor: Actor, plan: LivePlan, botName: string) {
    const { prisma } = this.deps;
    const user = await bestEffort(
      "read the member's timezone",
      prisma.user.findUnique({ where: { id: actor.userId }, select: { timezone: true } }),
    );
    const now = new Date(this.now());
    const recap = plan.resumed
      ? await bestEffort(
          "recap a resumed live call",
          loadCallRecap(prisma, plan.threadId, plan.callId),
        )
      : undefined;
    return {
      botName,
      ...(plan.language ? { language: plan.language } : {}),
      localTime: (user?.timezone && localDateTime(now, user.timezone)) || now.toISOString(),
      resumed: plan.resumed,
      ...(recap ? { recap } : {}),
    };
  }

  /**
   * Closes one of this member's calls that this process runs, without filing its hang-up: the
   * call goes on in a new session (a resume) or turn-based. The retryable reason is what keeps the
   * orchestrator from filing it.
   */
  private async abandon(userId: string, sessionId: string, callId: string): Promise<void> {
    const own = this.registry.get(sessionId);
    if (own) {
      if (own.plan.userId === userId && own.plan.callId === callId)
        await own.close("provider_closed");
      return;
    }
    await bestEffort(
      "ask another process to close a live call",
      publishFanout(this.options.realtime, userId, {
        v: 1,
        type: "end",
        reason: "abandoned",
        sessionId,
      }),
    );
  }

  /**
   * The single hang-up. This process's own call is ended in full; any other is asked to end over
   * the member's topic, and the hang-up is filed here as well so it stays correct if that
   * process died. Filing is idempotent, so both may.
   */
  async end(
    actor: Actor,
    input: {
      botId: string;
      callId: string;
      sessionId: string;
      durationSeconds?: number;
      abandon?: boolean;
    },
  ): Promise<void> {
    const thread = await resolveThreadTarget(this.deps.prisma, actor, { botId: input.botId });
    if (thread.kind !== "bot") throw new IsolationError();
    await assertTeachingSendAllowed(this.deps.prisma, actor.spaceId, thread.botId);
    if (input.abandon) {
      await this.abandon(actor.userId, input.sessionId, input.callId);
      return;
    }
    const file = () =>
      endCall(
        this.deps,
        actor,
        { botId: thread.botId, threadId: thread.threadId },
        {
          callId: input.callId,
          ...(input.durationSeconds === undefined
            ? {}
            : { durationSeconds: input.durationSeconds }),
        },
      );
    const own = this.registry.get(input.sessionId);
    if (own && own.plan.userId === actor.userId) {
      try {
        await file();
      } finally {
        await own.close("hangup");
      }
      return;
    }
    await bestEffort(
      "ask another process to end a live call",
      publishFanout(this.options.realtime, actor.userId, {
        v: 1,
        type: "end",
        reason: "user",
        sessionId: input.sessionId,
      }),
    );
    await file();
  }

  /** One call's events, for a client that follows them over the RPC stream. */
  events(
    actor: Actor,
    sessionId: string,
    signal: AbortSignal | undefined,
  ): AsyncGenerator<LiveClientEvent> {
    return followLiveEvents(
      this.options.realtime,
      actor.userId,
      sessionId,
      anySignal([this.shutdown.signal, ...(signal ? [signal] : [])]),
    );
  }

  /** Shutdown: hangs up every call this process runs, within a few seconds. */
  stop(): Promise<void> {
    return this.drain("server_stopping", deadlineSignal(DRAIN_MS));
  }

  /** Ends every call this process runs and refuses new ones; gives up waiting at the deadline. */
  async drain(reason: string, signal: AbortSignal): Promise<void> {
    const calls = this.registry.all();
    getLogger().info("draining live calls", { reason, count: calls.length });
    try {
      await bestEffort(
        "finish live calls on shutdown",
        withAbort(Promise.allSettled(calls.map((call) => call.close("server_shutdown"))), signal),
      );
    } finally {
      this.shutdown.abort(new Error("Live voice is shutting down."));
    }
  }
}

/** Live calls get this long to hang up and settle on shutdown. */
const DRAIN_MS = 8_000;

/**
 * The live voice service for a deployment with calls on, registered on the router's dependencies
 * so procedures and the voice status reach it. Undefined when calls are off.
 */
export function createLiveVoice(options: {
  deps: RouterDeps;
  realtime: RealtimeFanout;
  jobs: Parameters<typeof createLiveMeter>[0]["jobs"];
  env: Pick<AppEnv, "phoneCallsEnabled" | "encryptionKey">;
}): LiveVoiceService | undefined {
  const { deps, realtime, jobs, env } = options;
  if (!env.phoneCallsEnabled) return undefined;
  const service = new LiveVoiceService({
    deps,
    realtime,
    meter: createLiveMeter({ prisma: deps.prisma, jobs }),
    tickets: createLiveTicketCodec(liveRelayTicketSecret(env.encryptionKey)),
    endUserKey: liveEndUserKey(env.encryptionKey),
  });
  deps.liveVoice = service;
  return service;
}

/**
 * The one `upgrade` listener over this process's sockets: the desktop device path and the live
 * relay. Undefined when neither is on.
 */
export function upgradeListener(options: {
  devices: UpgradeListener | undefined;
  live: LiveVoiceService | undefined;
  env: Parameters<typeof isTrustedOrigin>[1];
}): UpgradeListener | undefined {
  const { devices, live, env } = options;
  if (!devices && !live) return undefined;
  return createUpgradeRouter({
    ...(devices ? { [USER_DEVICE_CONNECT_PATH]: devices } : {}),
    ...(live
      ? {
          [LIVE_RELAY_PATH]: createLiveRelay({
            redeem: (ticket) => live.redeem(ticket),
            attach: (redeemed, port) => live.attach(redeemed, port),
            isTrustedOrigin: (origin) => isTrustedOrigin(origin, env),
            signal: live.signal,
          }),
        }
      : {}),
  });
}
