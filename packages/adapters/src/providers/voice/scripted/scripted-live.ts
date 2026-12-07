import type {
  AdapterContext,
  AdapterDescriptor,
  LiveAudioPort,
  LiveClientAnswer,
  LiveClientOffer,
  LiveCommand,
  LiveEvent,
  LiveOpenRequest,
  LiveSession,
  LiveUsage,
  LiveVoiceCapabilities,
  LiveVoiceProvider,
} from "@rakazo/adapter-kit";
import { LiveVoiceError } from "@rakazo/adapter-kit";
import { abortableDelay } from "@rakazo/core";
import { deferred } from "@rakazo/core/test-async";
import { bestEffort } from "@rakazo/logging";
import type { LivePeer } from "../../../voice/live/live-peer.test-support.js";
import { LiveEventQueue } from "../../../voice/live/realtime-wire/event-queue.js";
import { voiceRequestError } from "../../../voice/voice-http.js";

/** Chosen by the fake key "scripted-live:<preset>"; any other key is "manual". */
export type ScriptedLivePreset = "manual" | "demo" | "secret" | "work" | "fail-open";

const PRESETS: readonly ScriptedLivePreset[] = ["manual", "demo", "secret", "work", "fail-open"];
const KEY_PREFIX = "scripted-live:";

export function scriptedLivePreset(apiKey: string): ScriptedLivePreset {
  if (!apiKey.startsWith(KEY_PREFIX)) return "manual";
  const preset = apiKey.slice(KEY_PREFIX.length);
  return PRESETS.find((candidate) => candidate === preset) ?? "manual";
}

/** What the demo assistant says, as the cumulative text a provider would stream. */
const DEMO_CAPTION_STEPS = [
  { text: "Hi, I'm here.", afterMs: 2000 },
  { text: "Hi, I'm here. What would you like to work on?", afterMs: 2500 },
] as const;
const DEMO_ITEM_ID = "scripted-assistant-1";
const USER_ITEM_ID = "scripted-user-1";
const PRESET_REQUESTS = {
  secret: { taskId: "scripted-secret-1", text: "show a secret card" },
  work: { taskId: "scripted-work-1", text: "look into pricing in the background" },
} as const;

export interface ScriptedLiveScript {
  /** open() rejects (use voiceRequestError(...) for account cases). */
  failOpen?: Error;
  /** Default: session.ready. */
  onOpen?: readonly LiveEvent[];
  onCommand?: (command: LiveCommand, session: ScriptedLiveSession) => readonly LiveEvent[];
  /** After this many commands the provider drops the session: session.closed("provider"). */
  dropAfterCommands?: number;
  /** Events wait on it (tests pass deferred().promise). */
  gate?: Promise<void>;
}

/** What open() was asked for. Never the key. */
export interface ScriptedLiveOpened {
  model: string;
  voiceId: string;
  toolNames: string[];
  transport: LiveClientOffer["transport"];
  endUserRef: string;
}

export interface ScriptedLiveHub {
  script: ScriptedLiveScript;
  opened: ScriptedLiveOpened[];
  sessions: ScriptedLiveSession[];
  reset(): void;
  latest(): ScriptedLiveSession | undefined;
}

export const scriptedLive: ScriptedLiveHub = {
  script: {},
  opened: [],
  sessions: [],
  reset() {
    scriptedLive.script = {};
    scriptedLive.opened.length = 0;
    scriptedLive.sessions.length = 0;
  },
  latest() {
    return scriptedLive.sessions.at(-1);
  },
};

export interface ScriptedLiveClock {
  /** Milliseconds; only differences are read. */
  now?: () => number;
  /** Paces the preset timelines. Defaults to abortableDelay. */
  delay?: (ms: number, signal: AbortSignal) => Promise<void>;
}

interface SessionInit extends ScriptedLiveClock {
  request: LiveOpenRequest;
  script: ScriptedLiveScript;
}

type Received = ReturnType<LivePeer["received"]>[number];

export class ScriptedLiveSession implements LiveSession, LivePeer {
  readonly providerSessionId: string;
  readonly clientAnswer: LiveClientAnswer;
  readonly audio?: LiveAudioPort;
  readonly commands: LiveCommand[] = [];
  readonly mic: Uint8Array[] = [];
  readonly played: { itemId: string; playedMs: number }[] = [];
  closedWith?: string;

  private readonly queue = new LiveEventQueue<LiveEvent>();
  private readonly script: ScriptedLiveScript;
  private readonly now: () => number;
  private readonly delay: (ms: number, signal: AbortSignal) => Promise<void>;
  private readonly timeline = new AbortController();
  private readonly startedAt: number;
  private readonly log: Received[];
  private readonly waiters: Array<{
    predicate: (command: LiveCommand) => boolean;
    resolve: (command: LiveCommand) => void;
    reject: (error: Error) => void;
  }> = [];
  private held: LiveEvent[] = [];
  private released: boolean;
  private eventsTaken = false;
  private finalUsage: LiveUsage | undefined;
  private audioHandler: Parameters<LiveAudioPort["onAudio"]>[0] | undefined;
  private generation = 0;

  constructor(init: SessionInit) {
    const { request, script } = init;
    this.script = script;
    this.now = init.now ?? Date.now;
    this.delay = init.delay ?? ((ms, signal) => abortableDelay(ms, signal));
    this.startedAt = this.now();
    this.providerSessionId = `scripted-live-${scriptedLive.sessions.length + 1}`;
    this.clientAnswer =
      request.client.transport === "webrtc"
        ? { transport: "webrtc", answerSdp: "v=0 scripted" }
        : { transport: "websocket" };
    if (request.client.transport === "websocket") this.audio = this.audioPort();
    this.log = [
      {
        kind: "setup",
        model: request.config.model,
        voiceId: request.config.voiceId,
        toolNames: request.config.tools.map((tool) => tool.name),
        instructions: request.config.instructions,
        sessionFacts: request.config.sessionFacts,
        store: undefined,
      },
    ];
    this.released = !script.gate;
    if (script.gate) {
      void script.gate.then(() => this.release());
    }
    for (const event of script.onOpen ?? [{ type: "session.ready" }]) this.emit(event);
  }

  events(): AsyncIterable<LiveEvent> {
    if (this.eventsTaken) throw new Error("A live session has one event consumer.");
    this.eventsTaken = true;
    return this.queue;
  }

  async send(command: LiveCommand): Promise<void> {
    if (this.closedWith !== undefined) {
      throw new LiveVoiceError("closed", "The live session is closed.");
    }
    this.commands.push(command);
    this.log.push(received(command));
    for (const waiter of this.waiters.splice(0)) {
      if (waiter.predicate(command)) waiter.resolve(command);
      else this.waiters.push(waiter);
    }
    for (const event of this.script.onCommand?.(command, this) ?? []) this.emit(event);
    const drop = this.script.dropAfterCommands;
    if (drop !== undefined && this.commands.length >= drop) this.finish("provider");
  }

  async close(reason: "client" | "idle" | "limit" | "shutdown"): Promise<LiveUsage> {
    return this.finish(reason);
  }

  /** Delivers an event as the provider would; it waits for the gate and is dropped after the close. */
  emit(event: LiveEvent): void {
    if (this.closedWith !== undefined) return;
    if (event.type === "session.closed") {
      this.finish(event.reason, event.usage);
      return;
    }
    if (this.released) this.queue.push(event);
    else this.held.push(event);
  }

  /** Audio of one assistant item, as the websocket transport would hand it to the relay. */
  emitAudio(pcm: Uint8Array, itemId: string): void {
    this.audioHandler?.({ pcm, itemId, generation: this.generation });
  }

  waitForCommand(predicate: (command: LiveCommand) => boolean): Promise<LiveCommand> {
    const existing = this.commands.find(predicate);
    if (existing) return Promise.resolve(existing);
    if (this.closedWith !== undefined) {
      return Promise.reject(new LiveVoiceError("closed", "The live session is closed."));
    }
    const waiter = deferred<LiveCommand>();
    this.waiters.push({ predicate, resolve: waiter.resolve, reject: waiter.reject });
    return waiter.promise;
  }

  userSpeaks(itemId: string, text: string): void {
    this.emit({ type: "user.speech", speaking: true });
    this.emit({ type: "transcript", role: "user", itemId, text, final: true });
    this.emit({ type: "user.speech", speaking: false });
  }

  assistantSpeaks(itemId: string, audio?: Uint8Array): void {
    this.emit({ type: "assistant.speech", itemId, speaking: true });
    if (audio) this.emitAudio(audio, itemId);
  }

  interrupt(itemId: string): void {
    this.generation += 1;
    this.emit({ type: "assistant.speech", itemId, speaking: false });
    this.emit({ type: "assistant.interrupted", itemId, generation: this.generation });
  }

  delegate(callId: string, request: string, kind: "request" | "stop" = "request"): void {
    this.emit({ type: "task.requested", taskId: callId, kind, text: request });
  }

  fail(kind: "auth" | "quota" | "rate_limit"): void {
    if (kind === "rate_limit") {
      this.emit({ type: "error", fatal: false, code: "rate_limited", message: "Rate limited." });
      return;
    }
    this.emit({ type: "error", fatal: true, code: kind, message: "The provider refused." });
    this.finish("error");
  }

  dropConnection(): void {
    this.finish("provider");
  }

  received(): Received[] {
    return [...this.log];
  }

  /** Runs the timeline of a key preset until the session closes. */
  async runPreset(preset: ScriptedLivePreset): Promise<void> {
    if (preset === "manual" || preset === "fail-open") return;
    const { signal } = this.timeline;
    const [first, ...rest] = DEMO_CAPTION_STEPS;
    this.emit({ type: "assistant.speech", itemId: DEMO_ITEM_ID, speaking: true });
    this.caption(first.text, false);
    await this.delay(first.afterMs, signal);
    for (const step of rest) {
      if (signal.aborted) return;
      this.caption(step.text, false);
      await this.delay(step.afterMs, signal);
    }
    if (signal.aborted) return;
    this.caption(DEMO_CAPTION_STEPS.at(-1)?.text ?? "", true);
    this.emit({ type: "assistant.speech", itemId: DEMO_ITEM_ID, speaking: false });
    if (preset === "demo") return;
    await this.delay(500, signal);
    if (signal.aborted) return;
    const request = PRESET_REQUESTS[preset];
    this.userSpeaks(USER_ITEM_ID, request.text);
    this.emit({
      type: "task.requested",
      taskId: request.taskId,
      kind: "request",
      text: request.text,
      userItemId: USER_ITEM_ID,
    });
  }

  private caption(text: string, final: boolean): void {
    this.emit({ type: "transcript", role: "assistant", itemId: DEMO_ITEM_ID, text, final });
  }

  private release(): void {
    if (this.released) return;
    this.released = true;
    const held = this.held;
    this.held = [];
    if (this.closedWith === undefined) for (const event of held) this.queue.push(event);
  }

  /** Ends the session once: held events first, then session.closed, then the end of the stream. */
  private finish(reason: LiveSessionClosedReason, usage?: LiveUsage): LiveUsage {
    if (this.finalUsage) return this.finalUsage;
    this.release();
    this.closedWith = reason;
    this.timeline.abort();
    const final = usage ?? {
      seconds: Math.max(0, Math.round((this.now() - this.startedAt) / 1000)),
    };
    this.finalUsage = final;
    this.log.push({ kind: "close" });
    this.queue.push({ type: "session.closed", reason, usage: final });
    this.queue.end();
    for (const waiter of this.waiters.splice(0)) {
      waiter.reject(new LiveVoiceError("closed", "The live session is closed."));
    }
    return final;
  }

  private audioPort(): LiveAudioPort {
    return {
      write: (pcm) => {
        if (this.closedWith !== undefined) return;
        this.mic.push(pcm);
        this.log.push({ kind: "mic", bytes: pcm.byteLength });
      },
      onAudio: (handler) => {
        this.audioHandler = handler;
      },
      reportPlayed: (itemId, playedMs) => {
        this.played.push({ itemId, playedMs });
        this.log.push({ kind: "truncate", itemId, playedMs });
      },
    };
  }
}

type LiveSessionClosedReason = Extract<LiveEvent, { type: "session.closed" }>["reason"];

function received(command: LiveCommand): Received {
  switch (command.type) {
    case "task.ack":
      return { kind: "ack", callId: command.taskId, status: command.result.status };
    case "task.progress":
      return { kind: "silent", text: command.text };
    case "task.say":
      return { kind: "say", text: command.text };
    case "context.append":
      return { kind: "context", text: command.text };
    case "mic.mute":
      return { kind: "mute", muted: command.muted };
  }
}

export const SCRIPTED_LIVE_CAPABILITIES: LiveVoiceCapabilities = {
  transports: ["webrtc", "websocket"],
  delegation: "function-tool",
  fullDuplex: true,
  stopTool: true,
  providerTruncates: ["webrtc"],
  silentContext: true,
  clientChannelLocked: true,
  inputTranscription: true,
  speechEvents: "native",
  billing: { unit: "seconds", startupSeconds: 0 },
  maxSessionSeconds: 3600,
};

export class ScriptedLiveProvider implements LiveVoiceProvider {
  constructor(private readonly clock: ScriptedLiveClock = {}) {}

  describe(_model: string): AdapterDescriptor<LiveVoiceCapabilities> {
    return {
      id: "scripted",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: SCRIPTED_LIVE_CAPABILITIES,
    };
  }

  async open(request: LiveOpenRequest, _context: AdapterContext): Promise<LiveSession> {
    request.signal.throwIfAborted();
    const preset = scriptedLivePreset(request.apiKey);
    const { script } = scriptedLive;
    if (script.failOpen) throw script.failOpen;
    if (preset === "fail-open")
      throw voiceRequestError(503, "scripted", "starting a live call", "");
    scriptedLive.opened.push({
      model: request.config.model,
      voiceId: request.config.voiceId,
      toolNames: request.config.tools.map((tool) => tool.name),
      transport: request.client.transport,
      endUserRef: request.endUserRef,
    });
    const session = new ScriptedLiveSession({ ...this.clock, request, script });
    scriptedLive.sessions.push(session);
    request.signal.addEventListener("abort", () => void session.close("shutdown"), { once: true });
    void bestEffort("scripted live preset", session.runPreset(preset));
    return session;
  }
}
