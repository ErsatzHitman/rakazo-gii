import type {
  DelegateResult,
  LiveClientEvent,
  LiveToolName,
  LiveTransportKind,
  NarrationKind,
} from "@rakazo/contracts";
import type { AdapterContext, AdapterDescriptor } from "./types.js";

export interface LiveVoiceCapabilities {
  readonly transports: readonly LiveTransportKind[];
  /** provider-native: the voice model has no tools; function-tool: it gets exactly delegate (+ stop_work). */
  readonly delegation: "provider-native" | "function-tool";
  readonly fullDuplex: boolean;
  /** The model can call stop_work. When false the UI stop control still works. */
  readonly stopTool: boolean;
  /** Transports on which the provider itself truncates its history to what was heard. */
  readonly providerTruncates: readonly LiveTransportKind[];
  /** task.progress reaches the model without making it speak. */
  readonly silentContext: boolean;
  /** The client leg cannot send provider control events. Required for any provider listing webrtc. */
  readonly clientChannelLocked: boolean;
  readonly inputTranscription: boolean;
  /** derived: the adapter synthesizes assistant.speech from output audio (300 ms hysteresis). */
  readonly speechEvents: "native" | "derived";
  readonly billing: { readonly unit: "seconds" | "tokens"; readonly startupSeconds: number };
  readonly maxSessionSeconds?: number;
}

export interface LiveToolDefinition {
  readonly name: LiveToolName;
  readonly description: string;
  readonly inputSchema: {
    readonly type: "object";
    readonly properties: Readonly<
      Record<string, { readonly type: "string"; readonly description: string }>
    >;
    readonly required: readonly string[];
  };
}

/** Everything the provider is told. Built server-side only. */
export interface LiveSessionConfig {
  readonly model: string;
  readonly voiceId: string;
  /** Static per delegation kind; never varies per request. */
  readonly instructions: string;
  /** Per-session facts (bot name, language, local time, resume recap); adapters place it at open, never in instructions. */
  readonly sessionFacts: string;
  /** Sent only by function-tool providers; provider-native adapters ignore it. */
  readonly tools: readonly LiveToolDefinition[];
  readonly language?: string;
  readonly turnTaking: "patient" | "balanced" | "quick";
  readonly interruptible: boolean;
  readonly idleTimeoutSeconds: number;
  readonly maxSessionSeconds: number;
}

export type LiveClientOffer =
  | { readonly transport: "webrtc"; readonly offerSdp: string }
  | { readonly transport: "websocket" };
export type LiveClientAnswer =
  | { readonly transport: "webrtc"; readonly answerSdp: string }
  | { readonly transport: "websocket" };

export interface LiveOpenRequest {
  /** Resolved server-side, never serialized, logged or echoed. */
  readonly apiKey: string;
  /** Opaque stable hash of the Rakazo user id (adapters send it as the provider's end-user identifier). Never a raw id or email. */
  readonly endUserRef: string;
  readonly config: LiveSessionConfig;
  readonly client: LiveClientOffer;
  readonly signal: AbortSignal;
}

/** A cumulative snapshot for providers that report one; adapters keep the latest and never sum. */
export interface LiveUsage {
  /** Wall clock from provider session start; always set. */
  readonly seconds: number;
  readonly activeSeconds?: number;
  readonly pausedSeconds?: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

export type LiveErrorCode =
  | "auth"
  | "quota"
  | "model_unavailable"
  | "rate_limited"
  | "provider"
  | "network"
  | "protocol"
  | "closed";

export type LiveEvent =
  | { type: "session.ready" }
  | { type: "user.speech"; speaking: boolean }
  | { type: "assistant.speech"; itemId: string; speaking: boolean }
  /** Cumulative text of one item, bounded at 32 KiB. Item ids are synthesized by adapters whose provider has none. */
  | {
      type: "transcript";
      role: "user" | "assistant";
      itemId: string;
      text: string;
      final: boolean;
    }
  /** `generation` is the new playback generation after the interruption. */
  | { type: "assistant.interrupted"; itemId: string; generation: number; playedMs?: number }
  /** taskId is the provider's call or delegation id: the idempotency key. userItemId is the latest final user transcript item. */
  | {
      type: "task.requested";
      taskId: string;
      kind: "request" | "stop";
      text: string;
      userItemId?: string;
    }
  | { type: "usage.updated"; usage: LiveUsage }
  | { type: "notice"; code: "rate_limited" | "provider" }
  /** `message` is key-scrubbed. */
  | { type: "error"; fatal: boolean; code: LiveErrorCode; message: string }
  /** Always the last event. */
  | {
      type: "session.closed";
      reason: "client" | "idle" | "limit" | "shutdown" | "provider" | "error";
      usage: LiveUsage;
    };

export type LiveCommand =
  /** The tool result; never blocks. */
  | { type: "task.ack"; taskId: string; result: DelegateResult }
  /** Silent context. */
  | { type: "task.progress"; text: string; taskId?: string }
  /** Spoken. */
  | { type: "task.say"; kind: NarrationKind; text: string; taskId?: string }
  /** Later facts; never interrupts speech. */
  | { type: "context.append"; text: string }
  /** Server-enforced mute. */
  | { type: "mic.mute"; muted: boolean };

/** websocket transport only. */
export interface LiveAudioPort {
  /** Mic PCM16 mono 24 kHz; dropped when the provider socket backs up. */
  write(pcm: Uint8Array): void;
  onAudio(handler: (chunk: { pcm: Uint8Array; itemId: string; generation: number }) => void): void;
  /** Cumulative ms of that item actually played; adapters that need it send a truncate. */
  reportPlayed(itemId: string, playedMs: number): void;
}

export interface LiveSession {
  readonly providerSessionId: string;
  readonly clientAnswer: LiveClientAnswer;
  readonly audio?: LiveAudioPort;
  /** One consumer; a second call throws. Ends after session.closed. */
  events(): AsyncIterable<LiveEvent>;
  /** Rejects with LiveVoiceError("closed") after close. */
  send(command: LiveCommand): Promise<void>;
  /** Idempotent. Resolves with final usage; never rejects. */
  close(reason: "client" | "idle" | "limit" | "shutdown"): Promise<LiveUsage>;
}

export interface LiveVoiceProvider {
  /** Capabilities depend on the model (one provider id can serve several wire families). */
  describe(model: string): AdapterDescriptor<LiveVoiceCapabilities>;
  open(request: LiveOpenRequest, context: AdapterContext): Promise<LiveSession>;
}

/** Where the orchestrator sends what the client may see. */
export interface LiveClientSink {
  emit(event: LiveClientEvent): void;
  /** websocket only; a no-op for webrtc. */
  audio(pcm: Uint8Array, generation: number): void;
  /** websocket only. */
  flush(generation: number, itemId: string): void;
}

/** One upgraded relay socket as the orchestrator sees it. */
export interface RelayPort extends LiveClientSink {
  readonly bufferedAmount: number;
  onMic(handler: (pcm: Uint8Array) => void): void;
  onMute(handler: (muted: boolean) => void): void;
  onPlayback(handler: (generation: number, playedMs: number) => void): void;
  onClose(handler: () => void): void;
  close(code: number, reason: string): void;
}
