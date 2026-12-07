import type {
  LiveCommand,
  LiveEvent,
  LiveSessionConfig,
  LiveToolDefinition,
} from "@rakazo/adapter-kit";
import { LIVE_AUDIO_SAMPLE_RATE } from "@rakazo/contracts";
import { narrationItem } from "../../../voice/live/live-voice.prompt.js";
import { wireErrorEvent } from "../../../voice/live/realtime-wire/error-classes.js";
import { base64ToPcm, PcmAligner, pcmToBase64 } from "../../../voice/live/realtime-wire/pcm.js";
import {
  parseDelegateArguments,
  ToolCallLedger,
} from "../../../voice/live/realtime-wire/tool-call-ledger.js";
import { TranscriptBook } from "../../../voice/live/realtime-wire/transcript-book.js";
import type {
  WireDialect,
  WireOut,
  WireState,
  WireStep,
} from "../../../voice/live/realtime-wire/wire-session.js";

/**
 * Every Realtime wire name in one table (design-wire 3). UNVERIFIED items are marked; the offline
 * emulator asserts what we send.
 */
export const REALTIME_WIRE = {
  /** The socket path under the API base; the model is a query parameter. */
  path: "/realtime",
  server: {
    created: "session.created",
    updated: "session.updated",
    speechStarted: "input_audio_buffer.speech_started",
    speechStopped: "input_audio_buffer.speech_stopped",
    userTranscriptDelta: "conversation.item.input_audio_transcription.delta",
    userTranscriptDone: "conversation.item.input_audio_transcription.completed",
    responseCreated: "response.created",
    audioDelta: "response.output_audio.delta",
    assistantTranscriptDelta: "response.output_audio_transcript.delta",
    assistantTranscriptDone: "response.output_audio_transcript.done",
    functionCallDone: "response.function_call_arguments.done",
    responseDone: "response.done",
    error: "error",
    /** Seen and deliberately not acted on. */
    ignored: new Set([
      "input_audio_buffer.committed",
      "input_audio_buffer.cleared",
      "conversation.item.created",
      "conversation.item.added",
      "conversation.item.done",
      "conversation.item.truncated",
      "conversation.item.input_audio_transcription.failed",
      "response.output_item.added",
      "response.output_item.done",
      "response.content_part.added",
      "response.content_part.done",
      "response.output_audio.done",
      "response.function_call_arguments.delta",
      "rate_limits.updated",
      "output_audio_buffer.started",
      "output_audio_buffer.stopped",
      "output_audio_buffer.cleared",
    ]),
  },
  client: {
    update: "session.update",
    audio: "input_audio_buffer.append",
    createItem: "conversation.item.create",
    createResponse: "response.create",
    truncate: "conversation.item.truncate",
  },
  transcriptionModel: "gpt-4o-mini-transcribe",
  /** semantic_vad eagerness by the neutral turn-taking setting. */
  eagerness: { patient: "low", balanced: "auto", quick: "high" } as const,
  /**
   * UNVERIFIED (design-wire 3): the role of items we add without speaking. `system` keeps
   * narration out of the user's turn; if the wire refuses it, change it here to `user`.
   */
  narrationRole: "system",
  /** design-wire 3 and contracts-adapters 9.2: the facts open the conversation as context. */
  factsRole: "user",
} as const;

function messageItem(role: string, text: string): WireOut {
  return {
    type: REALTIME_WIRE.client.createItem,
    item: { type: "message", role, content: [{ type: "input_text", text }] },
  };
}

function functionTool(tool: LiveToolDefinition): WireOut {
  return {
    type: "function",
    name: tool.name,
    description: tool.description,
    parameters: tool.inputSchema,
  };
}

/** The `session.update` sent on session.created (design-wire 3). Tools are exactly the config's. */
export function realtimeSessionUpdate(config: LiveSessionConfig): WireOut {
  const format = { type: "audio/pcm", rate: LIVE_AUDIO_SAMPLE_RATE };
  return {
    type: REALTIME_WIRE.client.update,
    session: {
      type: "realtime",
      output_modalities: ["audio"],
      instructions: config.instructions,
      audio: {
        input: {
          format,
          transcription: { model: REALTIME_WIRE.transcriptionModel },
          noise_reduction: null,
          turn_detection: {
            type: "semantic_vad",
            eagerness: REALTIME_WIRE.eagerness[config.turnTaking],
            create_response: true,
            interrupt_response: config.interruptible,
          },
        },
        output: { format, voice: config.voiceId },
      },
      tools: config.tools.map(functionTool),
      tool_choice: "auto",
      tracing: null,
    },
  };
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function stringOf(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function countOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Realtime to the neutral events. The model calls `delegate` and `stop_work` as function tools;
 * a barge-in truncates the assistant item to what the client reports it played.
 */
export interface RealtimeDialect extends WireDialect {
  /** Tool calls for a name other than delegate and stop_work, which are ignored. */
  ignoredToolCalls(): number;
}

export function createRealtimeDialect(): RealtimeDialect {
  const book = new TranscriptBook();
  const calls = new ToolCallLedger();
  const aligners = new Map<string, PcmAligner>();
  const speaking = new Set<string>();
  /** Items whose audio is dropped from now on: the response was cancelled by a barge-in. */
  const interrupted = new Set<string>();
  const cancelledResponses = new Set<string>();
  let playing: { itemId: string; responseId: string | undefined } | undefined;
  let responseInFlight = false;
  let responseWanted = false;
  let inputTokens = 0;
  let outputTokens = 0;
  let ignoredToolCalls = 0;

  function requestResponse(): WireOut[] {
    if (responseInFlight) {
      responseWanted = true;
      return [];
    }
    return [{ type: REALTIME_WIRE.client.createResponse }];
  }

  function toolCall(
    callId: string | undefined,
    name: unknown,
    argumentsJson: unknown,
  ): LiveEvent | undefined {
    if (callId === undefined || !calls.claim(callId)) return undefined;
    if (name !== "delegate" && name !== "stop_work") {
      ignoredToolCalls += 1;
      return undefined;
    }
    const userItemId = book.lastUserItemId();
    return {
      type: "task.requested",
      taskId: callId,
      kind: name === "stop_work" ? "stop" : "request",
      text: name === "stop_work" ? "" : (parseDelegateArguments(argumentsJson)?.request ?? ""),
      ...(userItemId ? { userItemId } : {}),
    };
  }

  /** Audio is still coming, or the client has not yet played all that it was given. */
  function isPlaying(itemId: string, state: WireState): boolean {
    const forwarded = state.forwardedMs(itemId);
    const reported = state.reportedMs(itemId);
    return forwarded > 0 && (responseInFlight || reported === undefined || reported < forwarded);
  }

  function bargeIn(state: WireState): WireStep {
    const events: LiveEvent[] = [{ type: "user.speech", speaking: true }];
    const send: WireOut[] = [];
    const current = playing;
    if (state.config.interruptible && current && isPlaying(current.itemId, state)) {
      const playedMs = state.playedMs(current.itemId);
      interrupted.add(current.itemId);
      if (current.responseId) cancelledResponses.add(current.responseId);
      if (speaking.delete(current.itemId)) {
        events.push({ type: "assistant.speech", itemId: current.itemId, speaking: false });
      }
      const text = book.has(current.itemId) ? book.finish("assistant", current.itemId) : undefined;
      if (text) events.push(text);
      events.push({
        type: "assistant.interrupted",
        itemId: current.itemId,
        generation: state.generation + 1,
        playedMs,
      });
      send.push({
        type: REALTIME_WIRE.client.truncate,
        item_id: current.itemId,
        content_index: 0,
        audio_end_ms: playedMs,
      });
      playing = undefined;
    }
    return { events, send };
  }

  function responseDone(message: Record<string, unknown>, state: WireState): WireStep {
    const response = recordOf(message.response);
    const events: LiveEvent[] = [];
    for (const itemId of speaking) {
      events.push({ type: "assistant.speech", itemId, speaking: false });
    }
    speaking.clear();
    const id = stringOf(response.id);
    if (id) cancelledResponses.delete(id);
    responseInFlight = false;
    const usage = recordOf(response.usage);
    if (Object.keys(usage).length > 0) {
      // The provider reports each response; the session keeps the running total as its snapshot.
      inputTokens += countOf(usage.input_tokens);
      outputTokens += countOf(usage.output_tokens);
      events.push({
        type: "usage.updated",
        usage: { seconds: state.elapsedSeconds(), inputTokens, outputTokens },
      });
    }
    if (response.status === "completed" && Array.isArray(response.output)) {
      for (const item of response.output) {
        const call = recordOf(item);
        if (call.type !== "function_call") continue;
        const event = toolCall(stringOf(call.call_id), call.name, call.arguments);
        if (event) events.push(event);
      }
    }
    const send = responseWanted ? requestResponse() : [];
    responseWanted = false;
    return { events, send };
  }

  const dialect: RealtimeDialect = {
    ignoredToolCalls: () => ignoredToolCalls,

    // Nothing is sent on connect: the provider speaks first and we answer session.created.
    setup: () => [],

    receive(message, state) {
      const { server } = REALTIME_WIRE;
      const type = typeof message.type === "string" ? message.type : "";
      switch (type) {
        case server.created: {
          const id = stringOf(recordOf(message.session).id);
          const send: WireOut[] = [realtimeSessionUpdate(state.config)];
          if (state.config.sessionFacts.trim() !== "") {
            send.push(messageItem(REALTIME_WIRE.factsRole, state.config.sessionFacts));
          }
          return { send, ...(id ? { providerSessionId: id } : {}) };
        }
        case server.updated:
          return { events: [{ type: "session.ready" }] };
        case server.speechStarted:
          return bargeIn(state);
        case server.speechStopped:
          return { events: [{ type: "user.speech", speaking: false }] };
        case server.userTranscriptDelta: {
          const itemId = stringOf(message.item_id);
          const delta = stringOf(message.delta);
          return itemId && delta ? { events: [book.append("user", itemId, delta)] } : {};
        }
        case server.userTranscriptDone: {
          const itemId = stringOf(message.item_id);
          const text = typeof message.transcript === "string" ? message.transcript : undefined;
          return itemId ? { events: [book.finish("user", itemId, text)] } : {};
        }
        case server.responseCreated:
          responseInFlight = true;
          return {};
        case server.audioDelta: {
          const itemId = stringOf(message.item_id);
          const responseId = stringOf(message.response_id);
          if (!itemId || typeof message.delta !== "string") return {};
          if (interrupted.has(itemId) || (responseId && cancelledResponses.has(responseId))) {
            return {};
          }
          let aligner = aligners.get(itemId);
          if (!aligner) {
            aligner = new PcmAligner();
            aligners.set(itemId, aligner);
          }
          const pcm = aligner.push(base64ToPcm(message.delta));
          if (!pcm) return {};
          playing = { itemId, responseId };
          const first = !speaking.has(itemId);
          speaking.add(itemId);
          return {
            ...(first ? { events: [{ type: "assistant.speech", itemId, speaking: true }] } : {}),
            audio: [{ itemId, pcm }],
          };
        }
        case server.assistantTranscriptDelta: {
          const itemId = stringOf(message.item_id);
          const delta = stringOf(message.delta);
          if (!itemId || !delta || interrupted.has(itemId)) return {};
          return { events: [book.append("assistant", itemId, delta)] };
        }
        case server.assistantTranscriptDone: {
          const itemId = stringOf(message.item_id);
          if (!itemId || interrupted.has(itemId)) return {};
          const text = typeof message.transcript === "string" ? message.transcript : undefined;
          return { events: [book.finish("assistant", itemId, text)] };
        }
        case server.functionCallDone: {
          const event = toolCall(stringOf(message.call_id), message.name, message.arguments);
          return event ? { events: [event] } : {};
        }
        case server.responseDone:
          return responseDone(message, state);
        case server.error: {
          const event = wireErrorEvent(recordOf(message.error));
          return event ? { events: [event] } : {};
        }
        default:
          return server.ignored.has(type) ? {} : { unknownType: type };
      }
    },

    command(command: LiveCommand) {
      const { client } = REALTIME_WIRE;
      switch (command.type) {
        case "task.ack":
          return [
            {
              type: client.createItem,
              item: {
                type: "function_call_output",
                call_id: command.taskId,
                output: JSON.stringify(command.result),
              },
            },
            ...requestResponse(),
          ];
        case "task.progress":
          return [messageItem(REALTIME_WIRE.narrationRole, narrationItem("status", command.text))];
        case "task.say": {
          const item = messageItem(
            REALTIME_WIRE.narrationRole,
            narrationItem(command.kind, command.text),
          );
          return responseInFlight ? [item] : [item, { type: client.createResponse }];
        }
        case "context.append":
          return [messageItem(REALTIME_WIRE.narrationRole, command.text)];
        case "mic.mute":
          // The session stops forwarding the microphone; the provider has no mute message.
          return [];
      }
    },

    micMessage: (pcm) => ({ type: REALTIME_WIRE.client.audio, audio: pcmToBase64(pcm) }),
  };
  return dialect;
}
