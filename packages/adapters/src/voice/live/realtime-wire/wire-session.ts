import type {
  LiveAudioPort,
  LiveClientAnswer,
  LiveCommand,
  LiveEvent,
  LiveSession,
  LiveSessionConfig,
  LiveUsage,
} from "@rakazo/adapter-kit";
import { LiveVoiceError } from "@rakazo/adapter-kit";
import { abortableDelay } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import { scrubSecrets } from "./error-classes.js";
import { LiveEventQueue } from "./event-queue.js";
import type { LiveSocket } from "./live-socket.js";
import { clampPlayedMs, pcmDurationMs } from "./pcm.js";

/** Mic audio is dropped, never queued, once this much is waiting to be sent. */
export const MIC_BACKPRESSURE_BYTES = 1024 * 1024;
const DEFAULT_CLOSE_GRACE_MS = 5000;
/** Derived speech ends this long after the last audio. */
export const SPEECH_HYSTERESIS_MS = 300;
const MAX_REMEMBERED_EVENT_IDS = 1024;
const MAX_REMEMBERED_ITEMS = 32;
const MAX_UNKNOWN_NOTICES = 16;

export type WireOut = Record<string, unknown>;

export interface WireState {
  readonly config: LiveSessionConfig;
  /** The playback generation; the session raises it on every assistant.interrupted. */
  readonly generation: number;
  /** Aborts when the session ends. */
  readonly signal: AbortSignal;
  /** What the client reported as played, else the audio forwarded, never above the audio forwarded. */
  playedMs(itemId: string): number;
  /** Audio of the item that was handed to the client. */
  forwardedMs(itemId: string): number;
  /** What the client reported as played; undefined before its first report. */
  reportedMs(itemId: string): number | undefined;
  elapsedSeconds(): number;
  /** Waits on the session's clock; ends early when the session ends. */
  delay(ms: number): Promise<void>;
}

export interface WireStep {
  events?: LiveEvent[];
  send?: WireOut[];
  /** Audio of the assistant. Without an audio port it only feeds derived speech. */
  audio?: { itemId: string; pcm: Uint8Array }[];
  providerSessionId?: string;
  /** A message the dialect does not know; the session reports one notice per distinct type. */
  unknownType?: string;
  /** Work that finishes after a wait. Its step is applied when it arrives, unless the session has ended. */
  later?: Promise<WireStep>;
}

/** The only part of a live session that differs between provider wire protocols. */
export interface WireDialect {
  /** Sent right after connect. */
  setup(config: LiveSessionConfig): WireOut[];
  /** A stateful parser of one provider message. */
  receive(message: Record<string, unknown>, state: WireState): WireStep;
  command(command: LiveCommand, state: WireState): WireOut[];
  /** Asks the provider to end the session; its final usage arrives with its closing event. */
  closeMessage?(): WireOut;
  /** websocket transport only. */
  micMessage?(pcm: Uint8Array): WireOut;
}

export interface WireSessionOptions {
  socket: LiveSocket;
  dialect: WireDialect;
  config: LiveSessionConfig;
  providerSessionId: string;
  clientAnswer: LiveClientAnswer;
  /** websocket transport: expose the audio port. */
  withAudio: boolean;
  /** derived: assistant.speech comes from the audio itself. */
  speechEvents?: "native" | "derived";
  /** How long close() waits for the provider's final usage. */
  closeGraceMs?: number;
  /** Milliseconds; only differences are read. */
  now?: () => number;
  delay?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Removed from every error message. */
  secrets?: readonly string[];
  queueCapacity?: number;
}

export interface WireSession extends LiveSession {
  /** Settles when the provider is ready, or rejects with the LiveVoiceError that ended the session first. */
  readonly ready: Promise<void>;
}

type MutableWireState = { -readonly [K in keyof WireState]: WireState[K] };
type ClosedEvent = Extract<LiveEvent, { type: "session.closed" }>;
type CloseReason = ClosedEvent["reason"];

class WireSessionImpl implements WireSession {
  readonly clientAnswer: LiveClientAnswer;
  readonly audio?: LiveAudioPort;
  readonly ready: Promise<void>;

  private providerId: string;
  private readonly queue: LiveEventQueue<LiveEvent>;
  private readonly lifecycle = new AbortController();
  private readonly now: () => number;
  private readonly delayMs: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly startedAt: number;
  private readonly secrets: readonly string[];
  private readonly closeGraceMs: number;
  private readonly derived: boolean;
  private readonly state: MutableWireState;
  private readonly forwardedBytes = new Map<string, number>();
  private readonly reported = new Map<string, number>();
  private readonly seenEventIds = new Set<string>();
  private readonly noticedUnknown = new Set<string>();
  private audioHandler: Parameters<LiveAudioPort["onAudio"]>[0] | undefined;
  private eventsTaken = false;
  private readySeen = false;
  private resolveReady!: () => void;
  private rejectReady!: (error: Error) => void;
  private readyFailure: LiveVoiceError | undefined;
  private finished = false;
  private closing: Promise<LiveUsage> | undefined;
  private requestedReason: CloseReason | undefined;
  private terminal: LiveEvent[] = [];
  private finalUsage: LiveUsage | undefined;
  private latestUsage: LiveUsage | undefined;
  private resolveFinished!: () => void;
  private readonly finishedPromise: Promise<void>;
  private muted = false;
  private speaking = false;
  private lastAudioAt = 0;
  private burst = 0;

  constructor(private readonly options: WireSessionOptions) {
    this.clientAnswer = options.clientAnswer;
    this.providerId = options.providerSessionId;
    this.queue = new LiveEventQueue<LiveEvent>(options.queueCapacity);
    this.now = options.now ?? Date.now;
    this.delayMs = options.delay ?? abortableDelay;
    this.startedAt = this.now();
    this.secrets = options.secrets ?? [];
    this.closeGraceMs = options.closeGraceMs ?? DEFAULT_CLOSE_GRACE_MS;
    this.derived = options.speechEvents === "derived";
    this.ready = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    // open() may stop waiting (the webrtc sideband does not wait); a late rejection is not unhandled.
    void bestEffort("live wire session ready", this.ready);
    this.finishedPromise = new Promise<void>((resolve) => {
      this.resolveFinished = resolve;
    });
    this.state = {
      config: options.config,
      generation: 0,
      signal: this.lifecycle.signal,
      playedMs: (itemId) => this.playedMs(itemId),
      forwardedMs: (itemId) => pcmDurationMs(this.forwardedBytes.get(itemId) ?? 0),
      reportedMs: (itemId) => this.reported.get(itemId),
      elapsedSeconds: () => this.elapsedSeconds(),
      delay: (ms) => this.delayMs(ms, this.lifecycle.signal),
    };
    if (options.withAudio) this.audio = this.audioPort();
    options.socket.onMessage((json) => this.onMessage(json));
    options.socket.onClose(() => this.onSocketClosed());
    for (const out of options.dialect.setup(options.config)) this.transmit(out);
  }

  get providerSessionId(): string {
    return this.providerId;
  }

  events(): AsyncIterable<LiveEvent> {
    if (this.eventsTaken) throw new Error("A live session has one event consumer.");
    this.eventsTaken = true;
    const { queue } = this;
    const tail = () => this.terminal;
    return (async function* () {
      yield* queue;
      yield* tail();
    })();
  }

  async send(command: LiveCommand): Promise<void> {
    if (this.finished || this.requestedReason !== undefined) {
      throw new LiveVoiceError("closed", "The live session is closed.");
    }
    if (command.type === "mic.mute") this.muted = command.muted;
    for (const out of this.options.dialect.command(command, this.state)) {
      if (!this.transmit(out)) throw new LiveVoiceError("closed", "The live session is closed.");
    }
  }

  close(reason: "client" | "idle" | "limit" | "shutdown"): Promise<LiveUsage> {
    this.closing ??= this.runClose(reason);
    return this.closing;
  }

  private async runClose(reason: CloseReason): Promise<LiveUsage> {
    if (!this.finished) {
      this.requestedReason = reason;
      const message = this.options.dialect.closeMessage?.();
      if (message && this.transmit(message)) await this.waitForProvider();
      this.finish(reason);
    }
    return this.finalUsage ?? this.usageNow();
  }

  /** The provider's final usage arrives with its closing event; a silent provider ends at the grace deadline. */
  private async waitForProvider(): Promise<void> {
    const grace = new AbortController();
    try {
      await Promise.race([this.finishedPromise, this.delayMs(this.closeGraceMs, grace.signal)]);
    } finally {
      grace.abort();
    }
  }

  private onMessage(json: string): void {
    if (this.finished) return;
    const message = parseMessage(json);
    if (!message) {
      this.noteUnknown("");
      return;
    }
    const eventId = message.event_id;
    if (typeof eventId === "string") {
      if (this.seenEventIds.has(eventId)) return;
      this.seenEventIds.add(eventId);
      if (this.seenEventIds.size > MAX_REMEMBERED_EVENT_IDS) {
        const oldest = this.seenEventIds.values().next().value;
        if (oldest !== undefined) this.seenEventIds.delete(oldest);
      }
    }
    try {
      this.apply(this.options.dialect.receive(message, this.state));
    } catch {
      this.noteUnknown("dialect");
    }
  }

  private apply(step: WireStep): void {
    if (this.finished) return;
    if (step.providerSessionId) this.providerId = step.providerSessionId;
    for (const out of step.send ?? []) this.transmit(out);
    for (const event of step.events ?? []) {
      if (this.finished) return;
      this.observe(event);
    }
    for (const chunk of step.audio ?? []) this.onAudio(chunk.itemId, chunk.pcm);
    if (step.unknownType !== undefined) this.noteUnknown(step.unknownType);
    if (step.later) {
      void bestEffort(
        "live wire deferred step",
        step.later.then((next) => this.apply(next)),
      );
    }
  }

  private observe(event: LiveEvent): void {
    switch (event.type) {
      case "session.ready":
        if (this.readySeen) return;
        this.readySeen = true;
        this.resolveReady();
        break;
      case "assistant.interrupted":
        this.state.generation += 1;
        this.emit({ ...event, generation: this.state.generation });
        return;
      case "usage.updated":
        this.latestUsage = event.usage;
        break;
      case "error":
        this.onFatalOrNot(this.scrubbed(event));
        return;
      case "session.closed":
        this.onProviderClosed(event);
        return;
      default:
        break;
    }
    this.emit(event);
  }

  private scrubbed(event: Extract<LiveEvent, { type: "error" }>): typeof event {
    return { ...event, message: scrubSecrets(event.message, this.secrets) };
  }

  private onFatalOrNot(event: Extract<LiveEvent, { type: "error" }>): void {
    this.emit(event);
    if (!event.fatal || this.finished) return;
    if (!this.readySeen) this.readyFailure = new LiveVoiceError(event.code, event.message);
    this.finish("error");
  }

  private onProviderClosed(event: ClosedEvent): void {
    this.finish(this.requestedReason ?? event.reason, event.usage);
  }

  private onSocketClosed(): void {
    if (this.finished) return;
    if (this.requestedReason !== undefined) {
      this.finish(this.requestedReason);
      return;
    }
    this.readyFailure = new LiveVoiceError("network", "The live connection dropped.");
    this.finish("error", undefined, {
      type: "error",
      fatal: true,
      code: "network",
      message: "The live connection dropped.",
    });
  }

  private noteUnknown(type: string): void {
    if (this.noticedUnknown.has(type) || this.noticedUnknown.size >= MAX_UNKNOWN_NOTICES) return;
    this.noticedUnknown.add(type);
    this.emit({ type: "notice", code: "provider" });
  }

  private emit(event: LiveEvent): void {
    if (this.finished) return;
    try {
      this.queue.push(event);
    } catch (error) {
      const overflow =
        error instanceof LiveVoiceError
          ? error
          : new LiveVoiceError("protocol", "The live event stream failed.", { cause: error });
      this.readyFailure ??= overflow;
      this.finish("error", undefined, {
        type: "error",
        fatal: true,
        code: "protocol",
        message: overflow.message,
      });
    }
  }

  private onAudio(providerItemId: string, pcm: Uint8Array): void {
    const itemId = this.derived ? this.noteDerivedSpeech() : providerItemId;
    this.forwardedBytes.set(itemId, (this.forwardedBytes.get(itemId) ?? 0) + pcm.byteLength);
    prune(this.forwardedBytes);
    this.audioHandler?.({ pcm, itemId, generation: this.state.generation });
  }

  /** Speech starts with the first audio and ends 300 ms after the last. Returns the id of this burst. */
  private noteDerivedSpeech(): string {
    this.lastAudioAt = this.now();
    if (!this.speaking) {
      this.speaking = true;
      this.burst += 1;
      this.emit({ type: "assistant.speech", itemId: this.burstId(), speaking: true });
      this.watchSilence(SPEECH_HYSTERESIS_MS);
    }
    return this.burstId();
  }

  private burstId(): string {
    return `assistant-audio-${this.burst}`;
  }

  private watchSilence(waitMs: number): void {
    void bestEffort(
      "live derived speech",
      this.state.delay(waitMs).then(() => {
        if (this.finished || !this.speaking) return;
        const quiet = this.now() - this.lastAudioAt;
        if (quiet >= SPEECH_HYSTERESIS_MS) {
          this.speaking = false;
          this.emit({ type: "assistant.speech", itemId: this.burstId(), speaking: false });
        } else {
          this.watchSilence(SPEECH_HYSTERESIS_MS - quiet);
        }
      }),
    );
  }

  private audioPort(): LiveAudioPort {
    return {
      write: (pcm) => this.writeMic(pcm),
      onAudio: (handler) => {
        this.audioHandler = handler;
      },
      reportPlayed: (itemId, playedMs) => {
        if (!Number.isFinite(playedMs)) return;
        this.reported.set(itemId, Math.max(this.reported.get(itemId) ?? 0, playedMs));
        prune(this.reported);
      },
    };
  }

  private writeMic(pcm: Uint8Array): void {
    if (this.finished || this.requestedReason !== undefined || this.muted) return;
    if (this.options.socket.bufferedAmount > MIC_BACKPRESSURE_BYTES) return;
    const out = this.options.dialect.micMessage?.(pcm);
    if (out) this.transmit(out);
  }

  private playedMs(itemId: string): number {
    const forwarded = pcmDurationMs(this.forwardedBytes.get(itemId) ?? 0);
    return clampPlayedMs(this.reported.get(itemId) ?? forwarded, forwarded);
  }

  private elapsedSeconds(): number {
    return Math.max(0, Math.round((this.now() - this.startedAt) / 1000));
  }

  private usageNow(provided?: LiveUsage): LiveUsage {
    return {
      ...this.latestUsage,
      ...provided,
      seconds: provided?.seconds ?? this.elapsedSeconds(),
    };
  }

  private transmit(out: WireOut): boolean {
    try {
      this.options.socket.send(JSON.stringify(out));
      return true;
    } catch {
      return false;
    }
  }

  /** Ends the stream once: what was buffered, an optional error, then session.closed last. */
  private finish(reason: CloseReason, provided?: LiveUsage, error?: LiveEvent): void {
    if (this.finished) return;
    const closing: LiveEvent[] = [];
    if (this.speaking) {
      this.speaking = false;
      closing.push({ type: "assistant.speech", itemId: this.burstId(), speaking: false });
    }
    this.finished = true;
    this.lifecycle.abort();
    this.finalUsage = this.usageNow(provided);
    if (error) closing.push(error);
    closing.push({ type: "session.closed", reason, usage: this.finalUsage });
    this.terminal = closing;
    this.queue.end();
    this.options.socket.close(1000);
    this.rejectReady(
      this.readyFailure ??
        new LiveVoiceError("closed", "The live session ended before it was ready."),
    );
    this.resolveFinished();
  }
}

function parseMessage(json: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps the newest entries of an insertion-ordered map. */
function prune(map: Map<string, number>): void {
  while (map.size > MAX_REMEMBERED_ITEMS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) return;
    map.delete(oldest);
  }
}

export function createWireSession(options: WireSessionOptions): WireSession {
  return new WireSessionImpl(options);
}
