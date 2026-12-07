import type { LiveCommand, LiveEvent, LiveSessionConfig } from "@rakazo/adapter-kit";
import { LiveVoiceError } from "@rakazo/adapter-kit";
import { LIVE_AUDIO_SAMPLE_RATE } from "@rakazo/contracts";
import { deadlineSignal, sliceWellFormed, withAbort } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import { narrationItem } from "../../../voice/live/live-voice.prompt.js";
import { scrubBody, wireErrorEvent } from "../../../voice/live/realtime-wire/error-classes.js";
import type {
  LiveSocket,
  LiveSocketFactory,
} from "../../../voice/live/realtime-wire/live-socket.js";
import { LiveSocketUpgradeError } from "../../../voice/live/realtime-wire/live-socket.js";
import { base64ToPcm, PcmAligner, pcmToBase64 } from "../../../voice/live/realtime-wire/pcm.js";
import { ToolCallLedger } from "../../../voice/live/realtime-wire/tool-call-ledger.js";
import {
  TranscriptBook,
  TurnSegmenter,
} from "../../../voice/live/realtime-wire/transcript-book.js";
import type {
  WireDialect,
  WireOut,
  WireSession,
  WireState,
  WireStep,
} from "../../../voice/live/realtime-wire/wire-session.js";
import { voiceRequestError } from "../../../voice/voice-http.js";

export const OPENAI_API_BASE = "https://api.openai.com/v1";
/** Sent by the trusted backend on the create call, the attach socket and the primary socket (design-wire 1). */
export const OPENAI_SAFETY_HEADER = "openai-safety-identifier";

/** Headers every provider request and socket upgrade carries. The key never goes anywhere else. */
export function openAiLiveHeaders(apiKey: string, endUserRef: string): Record<string, string> {
  return { authorization: `Bearer ${apiKey}`, [OPENAI_SAFETY_HEADER]: endUserRef };
}

/** What the tests of the adapters replace; production passes nothing. */
export interface OpenAiLiveOptions {
  apiBase?: string;
  fetch?: typeof globalThis.fetch;
  connect?: LiveSocketFactory;
  /** Milliseconds; only differences are read. */
  now?: () => number;
  delay?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const READY_DEADLINE_MS = 10_000;
const LIVE_VENDOR = "OpenAI";
const LIVE_ACTION = "starting a live call";

/** A refusal at open reaches the caller as the same error a refused request gets anywhere else. */
export function liveRefusal(status: number, body: unknown, secrets: readonly string[]): Error {
  return voiceRequestError(status, LIVE_VENDOR, LIVE_ACTION, scrubBody(body, secrets));
}

/** A failure that is not a refusal: the caller gave up, or the service could not be reached. */
export function liveNetworkFailure(error: unknown, signal: AbortSignal): unknown {
  if (signal.aborted) return error;
  return new LiveVoiceError("network", "Could not reach the live voice service.", { cause: error });
}

/** Opens a provider socket. A refused upgrade is a refusal; anything else is a network failure. */
export async function openLiveSocket(
  connect: LiveSocketFactory,
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  secrets: readonly string[],
): Promise<LiveSocket> {
  try {
    return await connect(url, headers, signal);
  } catch (error) {
    if (error instanceof LiveSocketUpgradeError)
      throw liveRefusal(error.status, error.body, secrets);
    throw liveNetworkFailure(error, signal);
  }
}

const REFUSAL_STATUS = { auth: 401, quota: 402, model_unavailable: 404 } as const;

/**
 * Waits for the provider to be ready. A fatal error before that point is the account's refusal;
 * a session that never becomes ready is closed.
 */
export async function awaitLiveReady(
  session: WireSession,
  signal: AbortSignal,
  secrets: readonly string[],
): Promise<void> {
  try {
    await withAbort(session.ready, deadlineSignal(READY_DEADLINE_MS, signal));
  } catch (error) {
    await bestEffort("close live session", session.close("shutdown"));
    if (error instanceof LiveVoiceError) {
      const status = REFUSAL_STATUS[error.code as keyof typeof REFUSAL_STATUS];
      throw status ? liveRefusal(status, { error: { message: error.message } }, secrets) : error;
    }
    throw liveNetworkFailure(error, signal);
  }
}

/** The socket origin of an https API base. */
export function openAiSocketBase(apiBase: string): string {
  return apiBase.replace(/^http/, "ws");
}

/**
 * Every GPT-Live wire name in one table (design-wire 2.1 to 2.5). Items marked UNVERIFIED are
 * the operator trial's questions (design-wire 6); the offline emulator asserts what we send.
 */
export const GPT_LIVE_WIRE = {
  paths: {
    create: "/live/sessions",
    attach: (sessionId: string) => `/live/sessions/${encodeURIComponent(sessionId)}/attach`,
    /** UNVERIFIED (design-wire 2.1): no documented way to end a session that never got a socket. */
    release: (sessionId: string) => `/live/sessions/${encodeURIComponent(sessionId)}`,
  },
  server: {
    started: "session.started",
    delegationCreated: "session.delegation.created",
    inputTranscript: "session.input_transcript.delta",
    outputTranscript: "session.output_transcript.delta",
    outputAudio: "session.output_audio.delta",
    usage: "session.usage.updated",
    closed: "session.closed",
    error: "error",
    /** Seen and deliberately not acted on: reflections, acknowledgements, standby, info. */
    ignored: new Set([
      "info",
      "session.paused",
      "session.resumed",
      "session.input_audio.append",
      "session.input_audio.muted",
      "session.input_audio.unmuted",
      "session.thinking.appended",
      "session.commentary.appended",
      "session.instructions.appended",
    ]),
  },
  client: {
    start: "session.start",
    audio: "session.input_audio.append",
    thinking: "session.thinking.append",
    commentary: "session.commentary.append",
    mute: "session.input_audio.mute",
    unmute: "session.input_audio.unmute",
    close: "session.close",
  },
  /** Close reasons (design-wire 2.4) that end the call for a reason other than the client's. */
  closeReasons: { expired: "limit" } as Record<string, "limit">,
  /** design-wire 2.1: the sideband must carry no client events, and the page gets no server events. */
  dataChannel: { allowed_client_events: [], allowed_server_events: [] },
  wakePolicy: { type: "speech", vad_threshold: 0.5 },
  /** Standby after silence, 5 to 60 s (design-wire 2.1). */
  idleTimeoutSeconds: { min: 5, max: 60 },
  /** design-wire 2.5: GPT-Live speaks its own acknowledgement; the append that follows cancels it. */
  delegation: { type: "client", acknowledgement_delay_ms: 0 },
  /** UNVERIFIED (design-wire 2.5): fragments can arrive unevenly, so the request is read after a short wait. */
  settleMs: 250,
  slackMs: 500,
  /** 500 tokens per append; about 1,800 characters. */
  appendMaxChars: 1800,
} as const;

function developerInput(sessionFacts: string): WireOut[] {
  return sessionFacts.trim() === ""
    ? []
    : [
        {
          type: "message",
          role: "developer",
          content: [{ type: "input_text", text: sessionFacts }],
        },
      ];
}

/** The fields shared by the create call and the primary socket's session.start. */
function sessionFields(config: LiveSessionConfig): WireOut {
  const input = developerInput(config.sessionFacts);
  return {
    model: config.model,
    instructions: config.instructions,
    ...(input.length > 0 ? { input } : {}),
    delegation: GPT_LIVE_WIRE.delegation,
    store: false,
  };
}

/** The body of `POST /live/sessions` for a browser call (design-wire 2.1). It never carries tools. */
export function gptLiveCreateBody(
  config: LiveSessionConfig,
  offerSdp: string,
  safetyIdentifier: string,
): WireOut {
  const { min, max } = GPT_LIVE_WIRE.idleTimeoutSeconds;
  return {
    session: {
      ...sessionFields(config),
      audio: { output: { voice: config.voiceId } },
      idle_timeout_s: Math.min(max, Math.max(min, Math.round(config.idleTimeoutSeconds))),
      wake_policy: GPT_LIVE_WIRE.wakePolicy,
      safety_identifier: safetyIdentifier,
      client: { data_channel: GPT_LIVE_WIRE.dataChannel },
    },
    transport: { type: "webrtc", sdp: offerSdp },
  };
}

/** The first message on the primary socket (design-wire 2.3). */
export function gptLiveSessionStart(config: LiveSessionConfig): WireOut {
  return {
    type: GPT_LIVE_WIRE.client.start,
    event_id: "start-1",
    session: {
      ...sessionFields(config),
      audio: {
        format: { type: "audio/pcm", rate: LIVE_AUDIO_SAMPLE_RATE },
        output: { voice: config.voiceId },
      },
    },
  };
}

interface Fragment {
  role: "user" | "assistant";
  text: string;
  endMs: number | undefined;
}

const MAX_FRAGMENTS = 400;

function numberOf(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export interface GptLiveDialectOptions {
  /** The primary socket carries session.start and the microphone; the sideband carries neither. */
  transport: "webrtc" | "websocket";
}

/**
 * GPT-Live to the neutral events. The provider sends no item ids, no turn ends and no tool calls:
 * items are synthesized from the transcript timeline, and a delegation becomes `task.requested`
 * with the text of what the user said since the last one.
 */
export function createGptLiveDialect(options: GptLiveDialectOptions): WireDialect {
  const book = new TranscriptBook();
  const segmenter = new TurnSegmenter(book);
  const delegations = new ToolCallLedger();
  const known = new Set<string>();
  const aligner = new PcmAligner();
  let fragments: Fragment[] = [];
  let consumed = 0;

  function transcript(role: "user" | "assistant", message: Record<string, unknown>): WireStep {
    const delta = typeof message.delta === "string" ? message.delta : "";
    if (delta === "") return {};
    const endMs = numberOf(message.end_ms);
    const events = segmenter.push({ role, delta, startMs: numberOf(message.start_ms), endMs });
    fragments.push({ role, text: delta, endMs });
    if (fragments.length > MAX_FRAGMENTS) {
      const dropped = MAX_FRAGMENTS / 2;
      fragments = fragments.slice(dropped);
      consumed = Math.max(0, consumed - dropped);
    }
    return { events };
  }

  /** What the user said since the last delegation or the assistant's last words, up to the offset. */
  function requestText(offsetMs: number | undefined): string {
    const limit =
      offsetMs === undefined ? Number.POSITIVE_INFINITY : offsetMs + GPT_LIVE_WIRE.slackMs;
    let index = fragments.length - 1;
    while (index >= consumed && (fragments[index]?.endMs ?? 0) > limit) index -= 1;
    const lastIncluded = index;
    const spoken: string[] = [];
    for (; index >= consumed; index -= 1) {
      const fragment = fragments[index];
      if (!fragment || fragment.role === "assistant") break;
      spoken.push(fragment.text);
    }
    if (lastIncluded >= consumed) consumed = lastIncluded + 1;
    return spoken.reverse().join("").replace(/\s+/g, " ").trim();
  }

  async function delegation(
    id: string,
    offsetMs: number | undefined,
    state: WireState,
  ): Promise<WireStep> {
    await state.delay(GPT_LIVE_WIRE.settleMs);
    if (state.signal.aborted) return {};
    const text = sliceWellFormed(requestText(offsetMs), 4000);
    const events: LiveEvent[] = [];
    const finished = segmenter.finishOpen("user");
    if (finished) events.push(finished);
    const userItemId = text === "" ? undefined : book.lastUserItemId();
    events.push({
      type: "task.requested",
      taskId: id,
      kind: "request",
      text,
      ...(userItemId ? { userItemId } : {}),
    });
    return { events };
  }

  function usage(message: Record<string, unknown>): LiveEvent[] {
    const reported = recordOf(message.usage);
    const seconds = numberOf(reported.seconds);
    if (seconds === undefined) return [];
    const activeSeconds = numberOf(reported.active_seconds);
    const pausedSeconds = numberOf(reported.paused_seconds);
    return [
      {
        type: "usage.updated",
        usage: {
          seconds,
          ...(activeSeconds === undefined ? {} : { activeSeconds }),
          ...(pausedSeconds === undefined ? {} : { pausedSeconds }),
        },
      },
    ];
  }

  function closed(message: Record<string, unknown>, state: WireState): LiveEvent[] {
    const reason = typeof message.reason === "string" ? message.reason : "";
    const seconds = numberOf(recordOf(message.usage).seconds) ?? state.elapsedSeconds();
    return [
      {
        type: "session.closed",
        reason: GPT_LIVE_WIRE.closeReasons[reason] ?? "provider",
        usage: { seconds },
      },
    ];
  }

  function appendMessage(type: string, taskId: string | undefined, content: string): WireOut {
    return {
      type,
      delegation_id: taskId !== undefined && known.has(taskId) ? taskId : null,
      content: sliceWellFormed(content, GPT_LIVE_WIRE.appendMaxChars),
    };
  }

  const dialect: WireDialect = {
    setup: (config) => (options.transport === "websocket" ? [gptLiveSessionStart(config)] : []),

    receive(message, state) {
      const { server } = GPT_LIVE_WIRE;
      const type = typeof message.type === "string" ? message.type : "";
      switch (type) {
        case server.started: {
          const id = recordOf(message.session).id;
          return {
            events: [{ type: "session.ready" }],
            ...(typeof id === "string" ? { providerSessionId: id } : {}),
          };
        }
        case server.inputTranscript:
          return transcript("user", message);
        case server.outputTranscript:
          return transcript("assistant", message);
        case server.outputAudio: {
          const encoded = typeof message.delta === "string" ? message.delta : "";
          const pcm = aligner.push(base64ToPcm(encoded));
          return pcm ? { audio: [{ itemId: "", pcm }] } : {};
        }
        case server.delegationCreated: {
          const id = recordOf(message.delegation).id;
          if (typeof id !== "string" || !delegations.claim(id)) return {};
          known.add(id);
          return { later: delegation(id, numberOf(message.offset_ms), state) };
        }
        case server.usage:
          return { events: usage(message) };
        case server.closed:
          return { events: closed(message, state) };
        case server.error: {
          const event = wireErrorEvent(recordOf(message.error));
          return event ? { events: [event] } : {};
        }
        default:
          return server.ignored.has(type) ? {} : { unknownType: type };
      }
    },

    command(command: LiveCommand) {
      const { client } = GPT_LIVE_WIRE;
      switch (command.type) {
        case "task.ack":
          return [appendMessage(client.thinking, command.taskId, command.result.note)];
        case "task.progress":
          return [
            appendMessage(client.thinking, command.taskId, narrationItem("status", command.text)),
          ];
        case "task.say":
          return [
            appendMessage(
              client.commentary,
              command.taskId,
              narrationItem(command.kind, command.text),
            ),
          ];
        case "context.append":
          return [appendMessage(client.thinking, undefined, command.text)];
        case "mic.mute":
          return [{ type: command.muted ? client.mute : client.unmute }];
      }
    },

    closeMessage: () => ({ type: GPT_LIVE_WIRE.client.close }),
  };

  if (options.transport === "websocket") {
    dialect.micMessage = (pcm) => ({
      type: GPT_LIVE_WIRE.client.audio,
      audio: pcmToBase64(pcm),
    });
  }
  return dialect;
}
