import type { LivePeer } from "../../../voice/live/live-peer.test-support.js";
import type { LiveSocketFactory } from "../../../voice/live/realtime-wire/live-socket.js";
import { LiveSocketUpgradeError } from "../../../voice/live/realtime-wire/live-socket.js";
import { base64ToPcm, pcmDurationMs, pcmToBase64 } from "../../../voice/live/realtime-wire/pcm.js";
import { OPENAI_API_BASE, OPENAI_SAFETY_HEADER } from "./openai-gpt-live-dialect.js";
import { MemorySocket } from "./openai-gpt-live-emulator.test-support.js";

type Received = ReturnType<LivePeer["received"]>[number];
type RefusalKind = "auth" | "quota";

export interface RealtimeEmulatorOptions {
  apiKey?: string;
  apiBase?: string;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/**
 * An in-process stand-in for the Realtime socket: session.created on connect, session.update
 * checked against what the adapter must send, function calls through response.done, and a
 * truncate that is refused when it asks for more audio than was sent (design-wire 3 and 5).
 */
export function createRealtimeEmulator(options: RealtimeEmulatorOptions = {}) {
  const apiKey = options.apiKey ?? "sk-test-emulator-key-0002";
  const apiBase = options.apiBase ?? OPENAI_API_BASE;
  const log: Received[] = [];
  const sent: Record<string, unknown>[] = [];
  const requestHeaders: Array<Record<string, string>> = [];
  const audioMs = new Map<string, number>();
  const urls: string[] = [];
  let refusal: RefusalKind | undefined;
  let socket: MemorySocket | undefined;
  let counter = 0;
  let model = "";
  let awaitingFacts = false;
  let responseId: string | undefined;
  let setup: Extract<Received, { kind: "setup" }> | undefined;

  const nextId = (prefix: string) => `${prefix}_${++counter}`;

  function emit(message: Record<string, unknown>): void {
    socket?.server.send({ event_id: nextId("event"), ...message });
  }

  function error(code: string, message: string, extra: Record<string, unknown> = {}): void {
    emit({ type: "error", error: { type: "invalid_request_error", code, message, ...extra } });
  }

  function validateUpdate(session: Record<string, unknown>): string[] {
    const input = record(record(session.audio).input);
    const output = record(record(session.audio).output);
    const detection = record(input.turn_detection);
    const format = { type: "audio/pcm", rate: 24000 };
    const problems: string[] = [];
    if (session.type !== "realtime") problems.push("type");
    if (JSON.stringify(session.output_modalities) !== '["audio"]')
      problems.push("output_modalities");
    if (JSON.stringify(input.format) !== JSON.stringify(format)) problems.push("input format");
    if (JSON.stringify(output.format) !== JSON.stringify(format)) problems.push("output format");
    if (record(input.transcription).model !== "gpt-4o-mini-transcribe")
      problems.push("transcription");
    if (input.noise_reduction !== null) problems.push("noise_reduction");
    if (detection.type !== "semantic_vad" || typeof detection.eagerness !== "string")
      problems.push("turn_detection");
    if (detection.create_response !== true) problems.push("create_response");
    if (typeof detection.interrupt_response !== "boolean") problems.push("interrupt_response");
    if (!Array.isArray(session.tools)) problems.push("tools");
    if (session.tool_choice !== "auto") problems.push("tool_choice");
    if (session.tracing !== null) problems.push("tracing");
    return problems;
  }

  function onClientMessage(message: Record<string, unknown>): void {
    sent.push(message);
    switch (message.type) {
      case "session.update": {
        const session = record(message.session);
        const problems = validateUpdate(session);
        if (problems.length > 0) {
          error("invalid_session", problems.join(", "), { event_id: message.event_id });
          return;
        }
        setup = {
          kind: "setup",
          model,
          voiceId: String(record(record(session.audio).output).voice),
          toolNames: (session.tools as unknown[]).map((tool) => String(record(tool).name)),
          instructions: String(session.instructions),
          sessionFacts: "",
          store: undefined,
        };
        log.push(setup);
        awaitingFacts = true;
        emit({ type: "session.updated", session });
        return;
      }
      case "input_audio_buffer.append":
        log.push({ kind: "mic", bytes: base64ToPcm(String(message.audio)).byteLength });
        return;
      case "conversation.item.create": {
        const item = record(message.item);
        if (item.type === "function_call_output") {
          const output = record(JSON.parse(String(item.output)));
          log.push({ kind: "ack", callId: String(item.call_id), status: String(output.status) });
          return;
        }
        const content = Array.isArray(item.content) ? record(item.content[0]) : {};
        const text = String(content.text);
        if (awaitingFacts && setup) {
          awaitingFacts = false;
          setup.sessionFacts = text;
          return;
        }
        log.push({ kind: "silent", text });
        return;
      }
      case "response.create": {
        if (responseId) {
          error("conversation_already_has_active_response", "A response is already in progress.");
          return;
        }
        const last = log.at(-1);
        if (last?.kind === "silent") log[log.length - 1] = { kind: "say", text: last.text };
        return;
      }
      case "conversation.item.truncate": {
        const itemId = String(message.item_id);
        const requested = Number(message.audio_end_ms);
        const available = audioMs.get(itemId);
        if (available === undefined || requested > available) {
          error("invalid_value", "The truncate is longer than the audio.", {
            event_id: message.event_id,
          });
          return;
        }
        log.push({ kind: "truncate", itemId, playedMs: requested });
        emit({ type: "conversation.item.truncated", item_id: itemId, audio_end_ms: requested });
        return;
      }
      default:
        return;
    }
  }

  const connect: LiveSocketFactory = async (url, headers) => {
    const lower = Object.fromEntries(
      Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
    );
    requestHeaders.push(lower);
    urls.push(url);
    const parsed = new URL(url);
    if (parsed.pathname !== `${new URL(apiBase).pathname}/realtime`) {
      throw new LiveSocketUpgradeError(404, { error: { code: "not_found" } });
    }
    if (lower.authorization !== `Bearer ${apiKey}`) {
      throw new LiveSocketUpgradeError(401, { error: { code: "invalid_api_key" } });
    }
    if (!lower[OPENAI_SAFETY_HEADER]) {
      throw new LiveSocketUpgradeError(400, { error: { code: "missing_safety_identifier" } });
    }
    if (refusal) {
      const kind = refusal;
      refusal = undefined;
      throw kind === "auth"
        ? new LiveSocketUpgradeError(401, { error: { code: "invalid_api_key" } })
        : new LiveSocketUpgradeError(429, {
            error: {
              type: "insufficient_quota",
              code: "insufficient_quota",
              message: "Out of quota.",
            },
          });
    }
    model = parsed.searchParams.get("model") ?? "";
    socket = new MemorySocket();
    socket.server.onMessage(onClientMessage);
    socket.server.onClose(() => log.push({ kind: "close" }));
    emit({ type: "session.created", session: { id: nextId("sess"), model } });
    return socket;
  };

  function startResponse(): string {
    if (!responseId) {
      responseId = nextId("resp");
      emit({ type: "response.created", response: { id: responseId, status: "in_progress" } });
    }
    return responseId;
  }

  function finishResponse(
    status: "completed" | "cancelled" = "completed",
    output: unknown[] = [],
  ): void {
    const id = responseId ?? nextId("resp");
    responseId = undefined;
    emit({
      type: "response.done",
      response: {
        id,
        status,
        output,
        usage: { input_tokens: 100, output_tokens: 40, input_token_details: { audio_tokens: 80 } },
      },
    });
  }

  const peer: LivePeer = {
    userSpeaks(itemId, text) {
      emit({ type: "input_audio_buffer.speech_started", item_id: itemId, audio_start_ms: 0 });
      emit({ type: "input_audio_buffer.speech_stopped", item_id: itemId, audio_end_ms: 1000 });
      emit({
        type: "conversation.item.input_audio_transcription.completed",
        item_id: itemId,
        content_index: 0,
        transcript: text,
      });
    },
    assistantSpeaks(itemId, audio) {
      const response = startResponse();
      if (!audio) return;
      audioMs.set(itemId, (audioMs.get(itemId) ?? 0) + pcmDurationMs(audio.byteLength));
      emit({
        type: "response.output_audio.delta",
        response_id: response,
        item_id: itemId,
        output_index: 0,
        content_index: 0,
        delta: pcmToBase64(audio),
      });
    },
    interrupt(itemId) {
      emit({
        type: "input_audio_buffer.speech_started",
        item_id: `barge-in-${itemId}`,
        audio_start_ms: 0,
      });
      if (responseId) finishResponse("cancelled");
    },
    delegate(callId, request, kind = "request") {
      startResponse();
      const name = kind === "stop" ? "stop_work" : "delegate";
      const args = JSON.stringify(kind === "stop" ? {} : { request });
      emit({
        type: "response.function_call_arguments.done",
        response_id: responseId,
        item_id: `item-${callId}`,
        call_id: callId,
        name,
        arguments: args,
      });
      finishResponse("completed", [
        { type: "function_call", call_id: callId, name, arguments: args, status: "completed" },
      ]);
    },
    fail(kind) {
      const failure = {
        auth: {
          type: "authentication_error",
          code: "invalid_api_key",
          message: `Incorrect API key provided: ${apiKey}.`,
        },
        quota: {
          type: "insufficient_quota",
          code: "insufficient_quota",
          message: "You exceeded your current quota.",
        },
        rate_limit: {
          type: "rate_limit_error",
          code: "rate_limit_exceeded",
          message: "Slow down.",
        },
      }[kind];
      emit({ type: "error", error: failure });
    },
    dropConnection: () => socket?.server.drop(),
    received: () => [...log],
  };

  return {
    apiKey,
    connect,
    peer,
    /** Messages the provider received, raw and in order. */
    sent,
    /** The headers of every socket upgrade. */
    requestHeaders,
    /** The URLs the adapter connected to. */
    urls,
    /** The next connection is refused. */
    refuseNext(kind: RefusalKind) {
      refusal = kind;
    },
    /** A raw message from the provider. */
    emit,
    /** The response in flight ends. */
    finishResponse,
    /** A call to a tool the session never offered. */
    unknownTool(callId: string) {
      emit({
        type: "response.function_call_arguments.done",
        item_id: `item-${callId}`,
        call_id: callId,
        name: "other_tool",
        arguments: "{}",
      });
    },
    /** The microphone as the provider received it. */
    micBytes: () =>
      log
        .flatMap((entry) => (entry.kind === "mic" ? [entry.bytes] : []))
        .reduce((a, b) => a + b, 0),
  };
}

export type RealtimeEmulator = ReturnType<typeof createRealtimeEmulator>;
