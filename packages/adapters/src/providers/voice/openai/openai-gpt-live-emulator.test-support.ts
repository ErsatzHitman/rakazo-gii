import { readdirSync, readFileSync } from "node:fs";
import type { LiveCommand, LiveEvent, LiveSessionConfig } from "@rakazo/adapter-kit";
import { DelegateStatusSchema } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import type { LivePeer } from "../../../voice/live/live-peer.test-support.js";
import { delegateResultNote } from "../../../voice/live/live-voice.prompt.js";
import { LIVE_VOICE_TOOLS } from "../../../voice/live/live-voice.tool-definition.js";
import type {
  LiveSocket,
  LiveSocketFactory,
} from "../../../voice/live/realtime-wire/live-socket.js";
import { LiveSocketUpgradeError } from "../../../voice/live/realtime-wire/live-socket.js";
import {
  base64ToPcm,
  clampPlayedMs,
  pcmDurationMs,
  pcmToBase64,
} from "../../../voice/live/realtime-wire/pcm.js";
import type {
  WireDialect,
  WireOut,
  WireState,
  WireStep,
} from "../../../voice/live/realtime-wire/wire-session.js";
import { OPENAI_API_BASE, OPENAI_SAFETY_HEADER } from "./openai-gpt-live-dialect.js";

/** The provider's end of an in-memory socket. */
export interface ServerEnd {
  send(message: unknown): void;
  onMessage(handler: (message: Record<string, unknown>) => void): void;
  /** A clean close from the server side. */
  close(code?: number, reason?: string): void;
  /** The connection dies without a close frame: the client sees 1006. */
  drop(): void;
  onClose(handler: () => void): void;
  isClosed(): boolean;
}

/** The client's end. `bufferedAmount` is settable so a test can back the socket up. */
export class MemorySocket implements LiveSocket {
  bufferedAmount = 0;
  closeCode: number | undefined;
  private messageHandler: ((json: string) => void) | undefined;
  private closeHandler: ((code: number, reason: string) => void) | undefined;
  private held: string[] = [];
  private finished: { code: number; reason: string } | undefined;
  private serverMessage: ((message: Record<string, unknown>) => void) | undefined;
  private serverClosed: (() => void) | undefined;
  readonly server: ServerEnd = {
    send: (message) => this.deliver(JSON.stringify(message)),
    onMessage: (handler) => {
      this.serverMessage = handler;
    },
    close: (code = 1000, reason = "") => this.finish(code, reason),
    drop: () => this.finish(1006, ""),
    onClose: (handler) => {
      this.serverClosed = handler;
    },
    isClosed: () => this.finished !== undefined,
  };

  send(json: string): void {
    if (this.finished) throw new Error("The live socket is closed.");
    this.serverMessage?.(JSON.parse(json) as Record<string, unknown>);
  }

  close(code = 1000, reason = ""): void {
    if (this.finished) return;
    this.closeCode = code;
    this.finish(code, reason);
  }

  onMessage(handler: (json: string) => void): void {
    this.messageHandler = handler;
    const held = this.held;
    this.held = [];
    for (const json of held) handler(json);
  }

  onClose(handler: (code: number, reason: string) => void): void {
    this.closeHandler = handler;
    if (this.finished) handler(this.finished.code, this.finished.reason);
  }

  private deliver(json: string): void {
    if (this.finished) return;
    queueMicrotask(() => {
      if (this.messageHandler) this.messageHandler(json);
      else this.held.push(json);
    });
  }

  private finish(code: number, reason: string): void {
    if (this.finished) return;
    this.finished = { code, reason };
    this.serverClosed?.();
    queueMicrotask(() => this.closeHandler?.(code, reason));
  }
}

type Received = ReturnType<LivePeer["received"]>[number];
type RefusalKind = "auth" | "quota";

const REPLAY_WINDOW_MS = 3000;
const ANSWER_SDP = "v=0\r\no=- 1 1 IN IP4 0.0.0.0\r\ns=-\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
/** Milliseconds of provider timeline one character of speech takes. */
const MS_PER_CHARACTER = 40;

export interface GptLiveEmulatorOptions {
  apiKey?: string;
  apiBase?: string;
  /** Milliseconds; the replay window and usage seconds read it. */
  now?: () => number;
}

interface Connection {
  kind: "primary" | "attach";
  sessionId: string;
  server: ServerEnd;
  started: boolean;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * An in-process stand-in for the live service: an HTTP create call, a primary socket and a
 * sideband socket, with no ports. It enforces what the adapter must send and replies like the
 * documented wire (design-wire 2 and 5).
 */
export function createGptLiveEmulator(options: GptLiveEmulatorOptions = {}) {
  const apiKey = options.apiKey ?? "sk-test-emulator-key-0001";
  const apiBase = options.apiBase ?? OPENAI_API_BASE;
  const now = options.now ?? Date.now;
  const log: Received[] = [];
  const sent: Record<string, unknown>[] = [];
  const creates: Record<string, unknown>[] = [];
  const requestHeaders: Array<Record<string, string>> = [];
  const released: string[] = [];
  const history: Array<{ at: number; message: Record<string, unknown> }> = [];
  const delegations = new Set<string>();
  const sessions = new Map<string, { startedAt: number }>();
  let refusal: RefusalKind | undefined;
  let attachFailures = 0;
  let holdClose = false;
  let counter = 0;
  let timeline = 0;
  let current: Connection | undefined;
  let lastSessionId = "";

  const nextId = (prefix: string) => `${prefix}_${++counter}`;
  const seconds = (sessionId: string) =>
    Math.max(0, Math.round((now() - (sessions.get(sessionId)?.startedAt ?? now())) / 1000));

  function refused(kind: RefusalKind): { status: number; body: unknown } {
    return kind === "auth"
      ? {
          status: 401,
          body: {
            error: {
              message: "Incorrect API key.",
              type: "invalid_request_error",
              code: "invalid_api_key",
            },
          },
        }
      : {
          status: 429,
          body: {
            error: {
              message: "You exceeded your current quota.",
              type: "insufficient_quota",
              code: "insufficient_quota",
            },
          },
        };
  }

  /** The headers every provider request must carry; a missing one is the adapter's bug. */
  function headerProblem(
    headers: Record<string, string>,
  ): { status: number; body: unknown } | undefined {
    if (headers.authorization !== `Bearer ${apiKey}`) return refused("auth");
    if (!headers[OPENAI_SAFETY_HEADER]) {
      return {
        status: 400,
        body: {
          error: { message: "A safety identifier is required.", code: "missing_safety_identifier" },
        },
      };
    }
    return undefined;
  }

  function createProblems(body: Record<string, unknown>, safetyId: string): string[] {
    const session = record(body.session);
    const channel = record(record(session.client).data_channel);
    const problems: string[] = [];
    if (typeof session.model !== "string") problems.push("model");
    if (session.store !== false) problems.push("store must be false");
    if (session.tools !== undefined) problems.push("tools must not be sent");
    if (record(session.delegation).type !== "client") problems.push("delegation must be client");
    if (
      JSON.stringify(channel.allowed_client_events) !== "[]" ||
      JSON.stringify(channel.allowed_server_events) !== "[]"
    ) {
      problems.push("the data channel must allow no events either way");
    }
    if (session.safety_identifier !== safetyId) problems.push("safety_identifier");
    const idle = session.idle_timeout_s;
    if (typeof idle !== "number" || idle < 5 || idle > 60) problems.push("idle_timeout_s");
    const transport = record(body.transport);
    if (transport.type !== "webrtc" || !String(transport.sdp).startsWith("v=0")) {
      problems.push("transport");
    }
    return problems;
  }

  function setupFrom(session: Record<string, unknown>): Received {
    const input = Array.isArray(session.input) ? record(session.input[0]) : {};
    const content = Array.isArray(input.content) ? record(input.content[0]) : {};
    return {
      kind: "setup",
      model: String(session.model),
      voiceId: String(record(record(session.audio).output).voice),
      toolNames: Array.isArray(session.tools)
        ? session.tools.map((tool) => String(record(tool).name))
        : [],
      instructions: String(session.instructions),
      sessionFacts: typeof content.text === "string" ? content.text : "",
      store: typeof session.store === "boolean" ? session.store : undefined,
    };
  }

  function emit(connection: Connection, message: Record<string, unknown>, withId = true): void {
    const full = withId ? { event_id: nextId("ev"), ...message } : message;
    history.push({ at: now(), message: full });
    if (!connection.server.isClosed()) connection.server.send(full);
  }

  function statusOfAck(content: string): string | undefined {
    return DelegateStatusSchema.options.find((status) => delegateResultNote(status) === content);
  }

  function onClientMessage(connection: Connection, message: Record<string, unknown>): void {
    const type = String(message.type);
    if (type === "session.start") {
      if (connection.kind === "attach") {
        emit(connection, {
          type: "error",
          error: {
            type: "invalid_request_error",
            code: "session_start_not_allowed",
            message: "The sideband does not start sessions.",
          },
        });
        return;
      }
      const session = record(message.session);
      const problems: string[] = [];
      if (record(record(session.audio).format).rate !== 24000) problems.push("audio format");
      if (record(session.delegation).type !== "client") problems.push("delegation");
      if (session.store !== false) problems.push("store");
      if (problems.length > 0) {
        emit(connection, {
          type: "error",
          error: {
            type: "invalid_request_error",
            code: "invalid_session",
            message: problems.join(", "),
          },
        });
        return;
      }
      connection.started = true;
      sent.push(message);
      log.push(setupFrom(session));
      sessions.set(connection.sessionId, { startedAt: now() });
      emit(connection, {
        type: "session.started",
        session: {
          id: connection.sessionId,
          expires_at: Math.floor(now() / 1000) + 3600,
          status: "active",
        },
      });
      return;
    }
    if (connection.kind === "primary" && !connection.started) {
      emit(connection, {
        type: "error",
        error: {
          type: "invalid_request_error",
          code: "session_start_required",
          message: "Send session.start first.",
        },
      });
      connection.server.close(1008);
      return;
    }
    sent.push(message);
    switch (type) {
      case "session.input_audio.append": {
        const bytes = base64ToPcm(String(message.audio)).byteLength;
        log.push({ kind: "mic", bytes });
        return;
      }
      case "session.thinking.append":
      case "session.commentary.append": {
        const id = message.delegation_id;
        if (id !== null && !(typeof id === "string" && delegations.has(id))) {
          emit(connection, {
            type: "error",
            error: {
              type: "invalid_request_error",
              code: "unknown_delegation",
              message: "Unknown delegation.",
              client_event_id: message.event_id,
            },
          });
          return;
        }
        const content = String(message.content);
        if (type === "session.commentary.append") {
          log.push({ kind: "say", text: content });
          return;
        }
        const status = id === null ? undefined : statusOfAck(content);
        log.push(
          status ? { kind: "ack", callId: String(id), status } : { kind: "silent", text: content },
        );
        return;
      }
      case "session.input_audio.mute":
      case "session.input_audio.unmute":
        log.push({ kind: "mute", muted: type.endsWith(".mute") });
        return;
      case "session.update":
        emit(connection, {
          type: "error",
          error: {
            type: "invalid_request_error",
            code: "immutable_field_update",
            message: "That field cannot change.",
            client_event_id: message.event_id,
          },
        });
        return;
      case "session.close":
        log.push({ kind: "close" });
        if (holdClose) return;
        emit(connection, {
          type: "session.closed",
          reason: "close_requested",
          usage: { seconds: seconds(connection.sessionId) },
          session: { id: connection.sessionId },
        });
        connection.server.close();
        return;
      default:
        return;
    }
  }

  function open(kind: Connection["kind"], sessionId: string): MemorySocket {
    const socket = new MemorySocket();
    const connection: Connection = {
      kind,
      sessionId,
      server: socket.server,
      started: kind === "attach",
    };
    socket.server.onMessage((message) => onClientMessage(connection, message));
    current = connection;
    lastSessionId = sessionId;
    if (kind === "attach") {
      const since = now() - REPLAY_WINDOW_MS;
      for (const entry of [...history]) {
        if (entry.at >= since) connection.server.send(entry.message);
      }
    }
    return socket;
  }

  const fetchStub = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const headers = Object.fromEntries(
      Object.entries((init?.headers ?? {}) as Record<string, string>).map(([name, value]) => [
        name.toLowerCase(),
        value,
      ]),
    );
    requestHeaders.push(headers);
    const method = init?.method ?? "GET";
    const base = new URL(apiBase).pathname;
    const path = url.pathname.slice(base.length);
    if (method === "DELETE" && path.startsWith("/live/sessions/")) {
      released.push(path.slice("/live/sessions/".length));
      return new Response(null, { status: 204 });
    }
    if (method !== "POST" || path !== "/live/sessions")
      return json(404, { error: { code: "not_found" } });
    const problem = headerProblem(headers);
    if (problem) return json(problem.status, problem.body);
    if (refusal) {
      const { status, body } = refused(refusal);
      refusal = undefined;
      return json(status, body);
    }
    const body = record(JSON.parse(String(init?.body)));
    const problems = createProblems(body, headers[OPENAI_SAFETY_HEADER] ?? "");
    if (problems.length > 0) {
      return json(422, {
        error: {
          type: "invalid_request_error",
          code: "invalid_request",
          message: problems.join("; "),
        },
      });
    }
    creates.push(body);
    const sessionId = nextId("live");
    sessions.set(sessionId, { startedAt: now() });
    history.push({
      at: now(),
      message: {
        event_id: nextId("ev"),
        type: "session.started",
        session: { id: sessionId, expires_at: Math.floor(now() / 1000) + 3600, status: "active" },
      },
    });
    log.push(setupFrom(record(body.session)));
    const reply = { session: { id: sessionId }, transport: { type: "webrtc", sdp: ANSWER_SDP } };
    if (JSON.stringify(reply).includes(apiKey)) throw new Error("The emulator would echo the key.");
    return json(201, reply);
  }) as typeof fetch;

  const connect: LiveSocketFactory = async (url, headers) => {
    const lower = Object.fromEntries(
      Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
    );
    requestHeaders.push(lower);
    const parsed = new URL(url);
    const path = parsed.pathname.slice(new URL(apiBase).pathname.length);
    const problem = headerProblem(lower);
    if (problem) throw new LiveSocketUpgradeError(problem.status, problem.body);
    const attach = /^\/live\/sessions\/([^/]+)\/attach$/.exec(path);
    if (attach?.[1]) {
      if (attachFailures > 0) {
        attachFailures -= 1;
        throw new Error("The sideband refused the connection.");
      }
      if (!sessions.has(attach[1]))
        throw new LiveSocketUpgradeError(404, { error: { code: "session_not_found" } });
      return open("attach", attach[1]);
    }
    if (path !== "/live/sessions")
      throw new LiveSocketUpgradeError(404, { error: { code: "not_found" } });
    if (refusal) {
      const { status, body } = refused(refusal);
      refusal = undefined;
      throw new LiveSocketUpgradeError(status, body);
    }
    return open("primary", nextId("live"));
  };

  function live(): Connection {
    if (!current) throw new Error("No live socket is open.");
    return current;
  }

  function fragment(role: "input" | "output", text: string) {
    const start = timeline;
    timeline += text.length * MS_PER_CHARACTER;
    emit(live(), {
      type: `session.${role}_transcript.delta`,
      delta: text,
      start_ms: start,
      end_ms: timeline,
    });
    timeline += 100;
  }

  const peer: LivePeer = {
    userSpeaks: (_itemId, text) => fragment("input", text),
    assistantSpeaks(_itemId, audio) {
      if (!audio) return;
      const connection = live();
      const delta = pcmToBase64(audio);
      if (connection.kind === "attach") {
        const start = timeline;
        timeline += pcmDurationMs(audio.byteLength);
        emit(
          connection,
          { type: "session.output_audio.delta", delta, start_ms: start, end_ms: timeline },
          false,
        );
      } else {
        emit(connection, { type: "session.output_audio.delta", delta }, false);
      }
    },
    /** GPT-Live yields to the user by itself and reports nothing. */
    interrupt: () => undefined,
    delegate(callId, _request, kind = "request") {
      if (kind === "stop") throw new Error("GPT-Live has no stop tool.");
      delegations.add(callId);
      emit(live(), {
        type: "session.delegation.created",
        offset_ms: timeline,
        delegation: { id: callId, type: "delegation", target: "client" },
      });
    },
    fail(kind) {
      const text = {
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
      emit(live(), { type: "error", error: text });
    },
    dropConnection() {
      const connection = live();
      if (connection.kind === "attach") {
        emit(connection, {
          type: "session.closed",
          reason: "connection_lost",
          usage: { seconds: seconds(connection.sessionId) },
        });
        connection.server.close();
      } else {
        connection.server.drop();
      }
    },
    received: () => [...log],
  };

  return {
    apiKey,
    fetch: fetchStub,
    connect,
    peer,
    /** Messages the provider received on the live socket, raw and in order. */
    sent,
    /** The bodies of accepted create calls. */
    creates,
    /** The headers of every request and socket upgrade. */
    requestHeaders,
    /** Sessions the adapter released over HTTP. */
    released,
    sessionId: () => lastSessionId,
    /** The next create call or primary socket is refused. */
    refuseNext(kind: RefusalKind) {
      refusal = kind;
    },
    /** The next attach attempts fail to connect. */
    failAttach(times: number) {
      attachFailures = times;
    },
    /** The provider stops answering session.close, as when it is slow to finalize. */
    holdClose() {
      holdClose = true;
    },
    /** A raw message from the provider on the live socket. */
    emit: (message: Record<string, unknown>) => emit(live(), message),
    /** A transcript fragment at an exact place on the provider timeline. */
    fragment(role: "input" | "output", delta: string, startMs: number, endMs: number) {
      emit(live(), {
        type: `session.${role}_transcript.delta`,
        delta,
        start_ms: startMs,
        end_ms: endMs,
      });
    },
    /** Moves the provider timeline forward, as silence does. */
    advanceTimeline(ms: number) {
      timeline += ms;
    },
    timeline: () => timeline,
    usage(total: { seconds: number; active?: number; paused?: number }) {
      emit(live(), {
        type: "session.usage.updated",
        usage: {
          seconds: total.seconds,
          active_seconds: total.active,
          paused_seconds: total.paused,
        },
      });
    },
    /** Opens a second sideband-style connection to the same session to see the replay. */
    reattach() {
      return connect(
        `${apiBase.replace(/^http/, "ws")}/live/sessions/${lastSessionId}/attach`,
        { authorization: `Bearer ${apiKey}`, [OPENAI_SAFETY_HEADER]: "replay-check" },
        new AbortController().signal,
      );
    },
  };
}

export type GptLiveEmulator = ReturnType<typeof createGptLiveEmulator>;

interface PendingTimer {
  due: number;
  resolve: () => void;
  signal: AbortSignal | undefined;
}

/**
 * A clock a test moves by hand. Its `delay` waits until `advance` passes the time, and ends early
 * when its signal aborts, as the real delay does.
 */
export function createFakeClock(start = 1_000_000) {
  let time = start;
  let timers: PendingTimer[] = [];
  return {
    now: () => time,
    delay(ms: number, signal?: AbortSignal): Promise<void> {
      return new Promise<void>((resolve) => {
        if (signal?.aborted) {
          resolve();
          return;
        }
        const timer: PendingTimer = { due: time + ms, resolve, signal };
        timers.push(timer);
        signal?.addEventListener(
          "abort",
          () => {
            timers = timers.filter((entry) => entry !== timer);
            resolve();
          },
          { once: true },
        );
      });
    },
    /** Moves time forward, firing each due timer in order and letting its follow-up work run. */
    async advance(ms: number): Promise<void> {
      await flush();
      const target = time + ms;
      for (;;) {
        const next = timers.filter((timer) => timer.due <= target).sort((a, b) => a.due - b.due)[0];
        if (!next) break;
        timers = timers.filter((timer) => timer !== next);
        time = Math.max(time, next.due);
        next.resolve();
        await flush();
      }
      time = target;
      await flush();
    },
    pending: () => timers.length,
  };
}

export type FakeClock = ReturnType<typeof createFakeClock>;

/** One wire message and what the dialect must make of it. */
export interface WireFixture {
  /** Where the message shape comes from; every fixture says. */
  source: string;
  /** Messages delivered first, to put the dialect in the state the message needs. */
  given?: Record<string, unknown>[];
  message: Record<string, unknown>;
  expect: {
    events?: unknown[];
    audio?: Array<{ itemId: string; bytes: number }>;
    send?: unknown[];
    /** The `type` of each message the dialect sends, when the bodies are not the point. */
    sendTypes?: string[];
    providerSessionId?: string;
    unknownType?: string;
  };
}

export function loadWireFixtures(family: "gpt-live" | "realtime"): Array<[string, WireFixture]> {
  const dir = new URL(`./fixtures/${family}/`, import.meta.url);
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => [
      name.replace(/\.json$/, ""),
      JSON.parse(readFileSync(new URL(name, dir), "utf8")) as WireFixture,
    ]);
}

export const FIXTURE_CONFIG: LiveSessionConfig = {
  model: "fixture-model",
  voiceId: "marin",
  instructions: "Static persona.",
  sessionFacts: "Bot: Ada",
  tools: LIVE_VOICE_TOOLS,
  turnTaking: "balanced",
  interruptible: true,
  idleTimeoutSeconds: 120,
  maxSessionSeconds: 3600,
};

export interface DialectOutcome {
  events: LiveEvent[];
  audio: Array<{ itemId: string; bytes: number }>;
  send: WireOut[];
  providerSessionId?: string;
  unknownType?: string;
}

/**
 * Feeds a dialect one message at a time with the state the session would give it: audio that was
 * handed to the client counts as forwarded, and a delay ends at once.
 */
export function createDialectBench(
  dialect: WireDialect,
  config: LiveSessionConfig = FIXTURE_CONFIG,
) {
  const forwarded = new Map<string, number>();
  const reported = new Map<string, number>();
  let generation = 0;
  let wait: (ms: number) => Promise<void> = () => Promise.resolve();
  const state: WireState = {
    config,
    get generation() {
      return generation;
    },
    signal: new AbortController().signal,
    forwardedMs: (itemId) => pcmDurationMs(forwarded.get(itemId) ?? 0),
    reportedMs: (itemId) => reported.get(itemId),
    playedMs: (itemId) => {
      const total = pcmDurationMs(forwarded.get(itemId) ?? 0);
      return clampPlayedMs(reported.get(itemId) ?? total, total);
    },
    elapsedSeconds: () => 7,
    delay: (ms) => wait(ms),
  };

  async function collect(first: WireStep): Promise<DialectOutcome> {
    const outcome: DialectOutcome = { events: [], audio: [], send: [] };
    let step: WireStep | undefined = first;
    while (step) {
      for (const event of step.events ?? []) {
        if (event.type === "assistant.interrupted") generation = event.generation;
        outcome.events.push(event);
      }
      for (const chunk of step.audio ?? []) {
        forwarded.set(chunk.itemId, (forwarded.get(chunk.itemId) ?? 0) + chunk.pcm.byteLength);
        outcome.audio.push({ itemId: chunk.itemId, bytes: chunk.pcm.byteLength });
      }
      outcome.send.push(...(step.send ?? []));
      if (step.providerSessionId) outcome.providerSessionId = step.providerSessionId;
      if (step.unknownType !== undefined) outcome.unknownType = step.unknownType;
      step = await step.later;
    }
    return outcome;
  }

  return {
    state,
    /** Receives a message and resolves any work the dialect deferred. */
    receive: (message: Record<string, unknown>) => collect(dialect.receive(message, state)),
    /** The client's report of how much of an item it played. */
    reportPlayed: (itemId: string, ms: number) => reported.set(itemId, ms),
    /** Replaces the wait the dialect uses, to hold a deferred step open. */
    waitWith: (next: (ms: number) => Promise<void>) => {
      wait = next;
    },
    command: (command: LiveCommand) => dialect.command(command, state),
  };
}

export async function replayWireFixture(
  dialect: WireDialect,
  fixture: WireFixture,
): Promise<DialectOutcome> {
  const bench = createDialectBench(dialect);
  for (const message of fixture.given ?? []) await bench.receive(message);
  return bench.receive(fixture.message);
}
