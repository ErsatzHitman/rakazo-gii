import type { LiveClientEvent, LiveClientFrame } from "@rakazo/contracts";
import {
  decodeLiveAudioFrame,
  isLiveMicFrame,
  LIVE_RELAY_PROTOCOL,
  LiveServerFrameSchema,
  MAX_LIVE_TEXT_FRAME_BYTES,
} from "@rakazo/contracts";
import { abortableDelay, anySignal } from "@rakazo/core";
import { serverHeadersForUrl } from "../../api/server-headers";

/** A ping goes out this often while the socket is open. */
export const RELAY_PING_INTERVAL_MS = 15_000;
/** No frame at all for this long means the socket is dead even if the OS has not noticed. */
export const RELAY_SILENCE_DEADLINE_MS = 30_000;

const OPEN = 1;
const NORMAL_CLOSURE = 1000;

export type RelayCloseReason = "closed" | "error" | "silence";

export type RelayHandlers = {
  onEvent(event: LiveClientEvent): void;
  /** Barge-in: the server moved playback to `generation`. */
  onFlush(frame: { generation: number; itemId: string }): void;
  onAudio(generation: number, pcm: Uint8Array): void;
  /** The socket ended without `close()` or an abort: the caller decides whether to resume. */
  onClose(reason: RelayCloseReason): void;
};

export type RelayConnection = {
  /** Raw PCM16 mono 24 kHz; anything else is dropped. */
  sendMic(pcm: Uint8Array): void;
  mute(muted: boolean): void;
  playbackReport(generation: number, playedMs: number): void;
  /** Says goodbye and closes; no handler runs afterwards. */
  close(): void;
};

/** The relay URL on the app's own server, or null when `path` would leave it. */
export function relayUrl(path: string, apiBase: string): string | null {
  try {
    const base = new URL(apiBase);
    const url = new URL(path, base);
    if (url.origin !== base.origin) return null;
    return url.href;
  } catch {
    return null;
  }
}

function webSocketUrl(httpUrl: string): string {
  return httpUrl.replace(/^http/, "ws");
}

type RelaySocket = {
  readyState: number;
  binaryType: string;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  send(data: string | Uint8Array): void;
  close(code?: number): void;
};

type RelaySocketConstructor = new (
  url: string,
  protocols: string[],
  options: { headers: Record<string, string> },
) => RelaySocket;

/**
 * Opens the relay socket. The one-use ticket rides in the subprotocol list, never in the URL, and
 * the server's own headers go only to the server they were configured for. A path that would
 * leave `apiBase`'s origin is refused before any socket exists.
 */
export function connectRelay(
  options: { path: string; ticket: string; apiBase: string; signal: AbortSignal },
  handlers: RelayHandlers,
): RelayConnection {
  const httpUrl = relayUrl(options.path, options.apiBase);
  if (!httpUrl) throw new Error("The relay address is not on this server.");
  const Socket = WebSocket as unknown as RelaySocketConstructor;
  const socket = new Socket(webSocketUrl(httpUrl), [LIVE_RELAY_PROTOCOL, options.ticket], {
    headers: { origin: "rakazo://", ...serverHeadersForUrl(httpUrl, options.apiBase) },
  });
  socket.binaryType = "arraybuffer";

  const stop = new AbortController();
  const stopped = anySignal([stop.signal, options.signal]);
  let lastInbound = Date.now();
  let mutedBeforeOpen: boolean | undefined;

  const sendFrame = (frame: LiveClientFrame) => {
    if (socket.readyState === OPEN && !stopped.aborted) socket.send(JSON.stringify(frame));
  };
  const finish = (reason: RelayCloseReason) => {
    if (stopped.aborted) return;
    stop.abort();
    handlers.onClose(reason);
  };
  const closeSocket = () => {
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    try {
      socket.close(NORMAL_CLOSURE);
    } catch {
      // Already closed.
    }
  };
  stopped.addEventListener("abort", closeSocket, { once: true });
  if (stopped.aborted) closeSocket();

  socket.onopen = () => {
    lastInbound = Date.now();
    if (mutedBeforeOpen !== undefined) sendFrame({ type: "mute", muted: mutedBeforeOpen });
    void pingLoop();
    void silenceWatch();
  };
  socket.onmessage = (event) => {
    if (stopped.aborted) return;
    lastInbound = Date.now();
    const { data } = event;
    if (typeof data === "string") {
      if (data.length > MAX_LIVE_TEXT_FRAME_BYTES) return;
      handleText(data);
    } else if (data instanceof ArrayBuffer) {
      const frame = decodeLiveAudioFrame(new Uint8Array(data));
      if (frame) handlers.onAudio(frame.generation, frame.pcm);
    }
  };
  socket.onerror = () => finish("error");
  socket.onclose = () => finish("closed");

  function handleText(text: string) {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return;
    }
    const frame = LiveServerFrameSchema.safeParse(json);
    if (!frame.success) return;
    if (frame.data.type === "event") handlers.onEvent(frame.data.event);
    else if (frame.data.type === "flush")
      handlers.onFlush({ generation: frame.data.generation, itemId: frame.data.itemId });
  }

  async function pingLoop() {
    while (!stopped.aborted) {
      await abortableDelay(RELAY_PING_INTERVAL_MS, stopped);
      sendFrame({ type: "ping" });
    }
  }

  async function silenceWatch() {
    while (!stopped.aborted) {
      const wait = lastInbound + RELAY_SILENCE_DEADLINE_MS - Date.now();
      if (wait <= 0) return finish("silence");
      await abortableDelay(wait, stopped);
    }
  }

  return {
    sendMic(pcm) {
      if (socket.readyState === OPEN && !stopped.aborted && isLiveMicFrame(pcm)) socket.send(pcm);
    },
    mute(muted) {
      if (socket.readyState === OPEN) sendFrame({ type: "mute", muted });
      else mutedBeforeOpen = muted;
    },
    playbackReport(generation, playedMs) {
      sendFrame({
        type: "playback",
        generation,
        playedMs: Math.max(0, Math.min(3_600_000, Math.round(playedMs))),
      });
    },
    close() {
      if (stopped.aborted) return;
      sendFrame({ type: "bye" });
      stop.abort();
    },
  };
}
