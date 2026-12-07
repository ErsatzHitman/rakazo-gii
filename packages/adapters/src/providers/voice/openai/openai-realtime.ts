import type {
  AdapterContext,
  AdapterDescriptor,
  LiveOpenRequest,
  LiveSession,
  LiveVoiceCapabilities,
  LiveVoiceProvider,
} from "@rakazo/adapter-kit";
import { LiveVoiceError } from "@rakazo/adapter-kit";
import { bestEffort } from "@rakazo/logging";
import { connectLiveSocket } from "../../../voice/live/realtime-wire/live-socket.js";
import { createWireSession } from "../../../voice/live/realtime-wire/wire-session.js";
import type { OpenAiLiveOptions } from "./openai-gpt-live-dialect.js";
import {
  awaitLiveReady,
  OPENAI_API_BASE,
  openAiLiveHeaders,
  openAiSocketBase,
  openLiveSocket,
} from "./openai-gpt-live-dialect.js";
import { createRealtimeDialect, REALTIME_WIRE } from "./openai-realtime-dialect.js";

export const REALTIME_CAPABILITIES: LiveVoiceCapabilities = {
  transports: ["websocket"],
  delegation: "function-tool",
  fullDuplex: false,
  stopTool: true,
  providerTruncates: [],
  silentContext: true,
  clientChannelLocked: true,
  inputTranscription: true,
  speechEvents: "native",
  billing: { unit: "tokens", startupSeconds: 0 },
  maxSessionSeconds: 3600,
};

/** The Realtime family over a server held WebSocket, with `delegate` and `stop_work` as function tools. */
export class OpenAiRealtimeProvider implements LiveVoiceProvider {
  constructor(private readonly options: OpenAiLiveOptions = {}) {}

  describe(_model: string): AdapterDescriptor<LiveVoiceCapabilities> {
    return {
      id: "openai",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: REALTIME_CAPABILITIES,
    };
  }

  async open(request: LiveOpenRequest, _context: AdapterContext): Promise<LiveSession> {
    request.signal.throwIfAborted();
    if (request.client.transport !== "websocket") {
      throw new LiveVoiceError("protocol", "This live model only runs over a server socket.");
    }
    const { apiKey, endUserRef, config, signal } = request;
    const secrets = [apiKey];
    const base = openAiSocketBase(this.options.apiBase ?? OPENAI_API_BASE);
    const socket = await openLiveSocket(
      this.options.connect ?? connectLiveSocket,
      `${base}${REALTIME_WIRE.path}?model=${encodeURIComponent(config.model)}`,
      openAiLiveHeaders(apiKey, endUserRef),
      signal,
      secrets,
    );
    const session = createWireSession({
      socket,
      dialect: createRealtimeDialect(),
      config,
      providerSessionId: "",
      clientAnswer: { transport: "websocket" },
      withAudio: true,
      speechEvents: "native",
      secrets,
      ...(this.options.now ? { now: this.options.now } : {}),
      ...(this.options.delay ? { delay: this.options.delay } : {}),
    });
    await awaitLiveReady(session, signal, secrets);
    signal.addEventListener(
      "abort",
      () => void bestEffort("close live session", session.close("shutdown")),
      { once: true },
    );
    return session;
  }
}
