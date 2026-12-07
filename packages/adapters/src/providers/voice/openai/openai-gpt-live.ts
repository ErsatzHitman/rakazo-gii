import type {
  AdapterContext,
  AdapterDescriptor,
  LiveOpenRequest,
  LiveSession,
  LiveVoiceCapabilities,
  LiveVoiceProvider,
} from "@rakazo/adapter-kit";
import { LiveVoiceError } from "@rakazo/adapter-kit";
import { deadlineSignal, retry } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import { validateAnswerSdp, validateOfferSdp } from "../../../voice/live/offer-sdp.js";
import type { LiveSocket } from "../../../voice/live/realtime-wire/live-socket.js";
import { connectLiveSocket } from "../../../voice/live/realtime-wire/live-socket.js";
import { createWireSession } from "../../../voice/live/realtime-wire/wire-session.js";
import { readVoiceJson } from "../../../voice/voice-http.js";
import type { OpenAiLiveOptions } from "./openai-gpt-live-dialect.js";
import {
  awaitLiveReady,
  createGptLiveDialect,
  GPT_LIVE_WIRE,
  gptLiveCreateBody,
  liveNetworkFailure,
  liveRefusal,
  OPENAI_API_BASE,
  openAiLiveHeaders,
  openAiSocketBase,
  openLiveSocket,
} from "./openai-gpt-live-dialect.js";

const CREATE_DEADLINE_MS = 20_000;
const RELEASE_DEADLINE_MS = 10_000;
const ATTACH_ATTEMPTS = 3;
const ATTACH_DELAY_MS = 250;
/** design-wire 2.4: keep the socket open this long for the provider's final usage. */
const CLOSE_GRACE_MS = 15_000;

export const GPT_LIVE_CAPABILITIES: LiveVoiceCapabilities = {
  transports: ["webrtc", "websocket"],
  delegation: "provider-native",
  fullDuplex: true,
  stopTool: false,
  providerTruncates: ["webrtc", "websocket"],
  silentContext: true,
  clientChannelLocked: true,
  inputTranscription: true,
  speechEvents: "derived",
  // The 15 s the provider bills when a browser call is created applies to webrtc only; the meter reads the transport.
  billing: { unit: "seconds", startupSeconds: 15 },
};

/** GPT-Live: a browser call brokered over SDP with a server sideband, or a server held socket. */
export class OpenAiGptLiveProvider implements LiveVoiceProvider {
  constructor(private readonly options: OpenAiLiveOptions = {}) {}

  describe(_model: string): AdapterDescriptor<LiveVoiceCapabilities> {
    return {
      id: "openai",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: GPT_LIVE_CAPABILITIES,
    };
  }

  async open(request: LiveOpenRequest, _context: AdapterContext): Promise<LiveSession> {
    request.signal.throwIfAborted();
    const session =
      request.client.transport === "webrtc"
        ? await this.openWebrtc(request, request.client.offerSdp)
        : await this.openWebsocket(request);
    request.signal.addEventListener(
      "abort",
      () => void bestEffort("close live session", session.close("shutdown")),
      { once: true },
    );
    return session;
  }

  private get apiBase(): string {
    return this.options.apiBase ?? OPENAI_API_BASE;
  }

  private connect() {
    return this.options.connect ?? connectLiveSocket;
  }

  /** One call, never retried: a failed create may still have started a billed session. */
  private async openWebrtc(request: LiveOpenRequest, offerSdp: string): Promise<LiveSession> {
    validateOfferSdp(offerSdp);
    const { apiKey, endUserRef, config, signal } = request;
    const headers = openAiLiveHeaders(apiKey, endUserRef);
    const secrets = [apiKey];
    let res: Response;
    try {
      res = await (this.options.fetch ?? globalThis.fetch)(
        `${this.apiBase}${GPT_LIVE_WIRE.paths.create}`,
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(gptLiveCreateBody(config, offerSdp, endUserRef)),
          signal: deadlineSignal(CREATE_DEADLINE_MS, signal),
        },
      );
    } catch (error) {
      throw liveNetworkFailure(error, signal);
    }
    const body = await readVoiceJson(res, { requireValid: res.ok });
    if (!res.ok) throw liveRefusal(res.status, body, secrets);
    const created = createdSession(body);
    if (!created.sessionId) {
      throw new LiveVoiceError("protocol", "The live service did not return a session.");
    }
    const { sessionId } = created;
    try {
      if (!created.answerSdp) {
        throw new LiveVoiceError("protocol", "The live service did not return an answer.");
      }
      validateAnswerSdp(created.answerSdp);
    } catch (error) {
      await this.release(sessionId, headers);
      throw error;
    }
    const socket = await this.attach(sessionId, headers, request);
    return createWireSession({
      socket,
      dialect: createGptLiveDialect({ transport: "webrtc" }),
      config,
      providerSessionId: sessionId,
      clientAnswer: { transport: "webrtc", answerSdp: created.answerSdp },
      withAudio: false,
      speechEvents: "derived",
      closeGraceMs: CLOSE_GRACE_MS,
      secrets,
      ...this.clock(),
    });
  }

  /** The sideband carries the delegations; a call without it is useless, so the session is released. */
  private async attach(
    sessionId: string,
    headers: Record<string, string>,
    request: LiveOpenRequest,
  ): Promise<LiveSocket> {
    const url = `${openAiSocketBase(this.apiBase)}${GPT_LIVE_WIRE.paths.attach(sessionId)}`;
    try {
      return await retry(
        () => openLiveSocket(this.connect(), url, headers, request.signal, [request.apiKey]),
        {
          attempts: ATTACH_ATTEMPTS,
          delayMs: ATTACH_DELAY_MS,
          retryable: () => !request.signal.aborted,
          signal: request.signal,
          ...(this.options.delay ? { delay: this.options.delay } : {}),
        },
      );
    } catch (error) {
      await this.release(sessionId, headers);
      if (request.signal.aborted) throw error;
      throw new LiveVoiceError("network", "The live call could not be attached.", { cause: error });
    }
  }

  private async openWebsocket(request: LiveOpenRequest): Promise<LiveSession> {
    const { apiKey, endUserRef, config, signal } = request;
    const secrets = [apiKey];
    const socket = await openLiveSocket(
      this.connect(),
      `${openAiSocketBase(this.apiBase)}${GPT_LIVE_WIRE.paths.create}`,
      openAiLiveHeaders(apiKey, endUserRef),
      signal,
      secrets,
    );
    const session = createWireSession({
      socket,
      dialect: createGptLiveDialect({ transport: "websocket" }),
      config,
      providerSessionId: "",
      clientAnswer: { transport: "websocket" },
      withAudio: true,
      speechEvents: "derived",
      closeGraceMs: CLOSE_GRACE_MS,
      secrets,
      ...this.clock(),
    });
    await awaitLiveReady(session, signal, secrets);
    return session;
  }

  private clock() {
    return {
      ...(this.options.now ? { now: this.options.now } : {}),
      ...(this.options.delay ? { delay: this.options.delay } : {}),
    };
  }

  /** Ends a provider session that never got a socket. */
  private async release(sessionId: string, headers: Record<string, string>): Promise<void> {
    await bestEffort(
      "release live session",
      (this.options.fetch ?? globalThis.fetch)(
        `${this.apiBase}${GPT_LIVE_WIRE.paths.release(sessionId)}`,
        { method: "DELETE", headers, signal: deadlineSignal(RELEASE_DEADLINE_MS) },
      ),
    );
  }
}

/** The session id and answer SDP of a 201 reply (design-wire 2.1). Both are opaque to us. */
function createdSession(body: unknown): { sessionId?: string; answerSdp?: string } {
  const { session, transport } = (body ?? {}) as {
    session?: { id?: unknown };
    transport?: { sdp?: unknown };
  };
  return {
    ...(typeof session?.id === "string" && session.id !== "" ? { sessionId: session.id } : {}),
    ...(typeof transport?.sdp === "string" ? { answerSdp: transport.sdp } : {}),
  };
}
