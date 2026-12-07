import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { RelayPort } from "@rakazo/adapter-kit";
import type { LiveClientEvent } from "@rakazo/contracts";
import { encodeLiveAudioFrame, LIVE_RELAY_PATH, LIVE_RELAY_PROTOCOL } from "@rakazo/contracts";
import { abortableDelay } from "@rakazo/core";
import { getLogger } from "@rakazo/logging";
import type { RawData } from "ws";
import { WebSocketServer } from "ws";
import {
  audioFrameSlices,
  encodeServerFrame,
  INBOUND_FRAMES_PER_SECOND,
  MAX_RELAY_PAYLOAD_BYTES,
  parseClientFrame,
  TokenBucket,
} from "./frame-codec.js";

export interface LiveRelayOptions<TRedeemed> {
  /** Verifies the ticket and re-checks the auth session and membership. null = refuse with 401 and no detail. */
  redeem(ticket: string): Promise<TRedeemed | null>;
  /** Takes the single-use lease, opens the provider, runs the call to its end. Rejects when the provider cannot open. */
  attach(redeemed: TRedeemed, port: RelayPort): Promise<void>;
  isTrustedOrigin(origin: string): boolean;
  signal: AbortSignal;
}

/** Clock and waits the relay uses, so a test settles them itself. */
export interface LiveRelayTuning {
  now?: () => number;
  /** Resolves after `ms`, or as soon as `signal` aborts. */
  delay?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** Presence heartbeat, not a data read: a socket that answers none of two pings is dead. */
export const RELAY_PING_INTERVAL_MS = 20_000;
export const RELAY_MAX_MISSED_PINGS = 2;
/** Audio bound for the client waits here when its socket backs up past this many bytes. */
export const RELAY_CLIENT_HIGH_WATER_BYTES = 512 * 1024;
/** A client that stays over the high-water mark this long is closed. */
export const RELAY_SLOW_CLIENT_MS = 5_000;
const MAX_TICKET_CHARS = 1024;
const OPEN = 1;
const TOKEN = /^[A-Za-z0-9._~-]+$/;

/** The subset of a `ws` socket the relay uses, so a test can pass a fake. */
export interface RelaySocket {
  readonly readyState: number;
  readonly bufferedAmount: number;
  send(
    data: string | Uint8Array,
    options: { binary: boolean },
    callback?: (error?: Error) => void,
  ): void;
  ping(): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
  on(event: "message", listener: (data: RawData, isBinary: boolean) => void): unknown;
  on(event: "close", listener: () => void): unknown;
  on(event: "pong", listener: () => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
}

type ResolvedTuning = Required<LiveRelayTuning>;

function logSocketError(message: string, error: unknown) {
  // The name and code only: an error message can carry the request it failed on.
  const { name, code } = error as { name?: string; code?: string };
  getLogger().warn(message, { error: name ?? "Error", code });
}

/**
 * One upgraded socket as the orchestrator sees it. Audio and mic frames are never queued for
 * a slow side: provider-bound audio is dropped by the orchestrator, client-bound audio keeps only
 * the newest 512 KiB. The port never logs or echoes what it carries.
 */
export function createRelayPort(socket: RelaySocket, tuning: ResolvedTuning): RelayPort {
  const life = new AbortController();
  const bucket = new TokenBucket(INBOUND_FRAMES_PER_SECOND, tuning.now);
  const closeHandlers: Array<() => void> = [];
  let micHandler: ((pcm: Uint8Array) => void) | undefined;
  let muteHandler: ((muted: boolean) => void) | undefined;
  let playbackHandler: ((generation: number, playedMs: number) => void) | undefined;
  // A mute sent before the orchestrator listens is not lost.
  let lastMuted: boolean | undefined;
  let closing = false;
  let missedPings = 0;
  const waiting: Array<{ generation: number; frame: Uint8Array }> = [];
  let waitingBytes = 0;
  let overSince: number | undefined;

  const isOpen = () => !closing && socket.readyState === OPEN;

  const shut = (code: number, reason: string) => {
    if (closing) return;
    closing = true;
    life.abort();
    waiting.length = 0;
    waitingBytes = 0;
    try {
      socket.close(code, reason);
    } catch {
      socket.terminate();
    }
  };

  const transmit = (data: string | Uint8Array, binary: boolean) => {
    if (!isOpen()) return;
    socket.send(data, { binary }, (error) => {
      if (error) {
        logSocketError("live relay send failed", error);
        socket.terminate();
      } else drain();
    });
  };

  const watchBacklog = () => {
    if (socket.bufferedAmount <= RELAY_CLIENT_HIGH_WATER_BYTES) {
      overSince = undefined;
      return;
    }
    overSince ??= tuning.now();
    if (tuning.now() - overSince >= RELAY_SLOW_CLIENT_MS) shut(1013, "Too slow");
  };

  function drain() {
    while (waiting.length && isOpen() && socket.bufferedAmount <= RELAY_CLIENT_HIGH_WATER_BYTES) {
      const next = waiting.shift()!;
      waitingBytes -= next.frame.byteLength;
      transmit(next.frame, true);
    }
    watchBacklog();
  }

  const guarded = (handler: () => void) => {
    try {
      handler();
    } catch (error) {
      logSocketError("live relay handler failed", error);
      shut(1011, "Unavailable");
    }
  };

  socket.on("message", (data, isBinary) => {
    if (closing) return;
    missedPings = 0;
    if (!bucket.take()) return shut(1008, "Too many frames");
    const parsed = parseClientFrame(data, isBinary);
    if (!parsed) return shut(1008, "Invalid frame");
    if (parsed.kind === "mic") return guarded(() => micHandler?.(parsed.pcm));
    const { frame } = parsed;
    switch (frame.type) {
      case "mute":
        lastMuted = frame.muted;
        return guarded(() => muteHandler?.(frame.muted));
      case "playback":
        return guarded(() => playbackHandler?.(frame.generation, frame.playedMs));
      case "ping": {
        const pong = encodeServerFrame({ type: "pong" });
        if (pong) transmit(pong, false);
        return;
      }
      case "bye":
        return shut(1000, "Goodbye");
    }
  });
  socket.on("pong", () => {
    missedPings = 0;
  });
  socket.on("error", (error) => {
    logSocketError("live relay socket error", error);
    socket.terminate();
  });
  socket.on("close", () => {
    closing = true;
    life.abort();
    for (const handler of closeHandlers.splice(0)) guarded(handler);
  });

  void (async () => {
    while (!life.signal.aborted) {
      await tuning.delay(RELAY_PING_INTERVAL_MS, life.signal);
      if (life.signal.aborted) return;
      if (missedPings >= RELAY_MAX_MISSED_PINGS) return socket.terminate();
      missedPings += 1;
      try {
        socket.ping();
      } catch {
        return socket.terminate();
      }
    }
  })();

  return {
    get bufferedAmount() {
      return socket.bufferedAmount + waitingBytes;
    },
    emit(event: LiveClientEvent) {
      const frame = encodeServerFrame({ type: "event", event });
      if (frame) transmit(frame, false);
      else getLogger().warn("live relay refused an event the contract does not allow");
    },
    audio(pcm, generation) {
      if (!isOpen()) return;
      for (const slice of audioFrameSlices(pcm)) {
        const frame = encodeLiveAudioFrame(generation, slice);
        waiting.push({ generation, frame });
        waitingBytes += frame.byteLength;
      }
      // The oldest audio is the stalest: keep what fits, newest last.
      while (waitingBytes > RELAY_CLIENT_HIGH_WATER_BYTES && waiting.length) {
        waitingBytes -= waiting.shift()!.frame.byteLength;
      }
      drain();
    },
    flush(generation, itemId) {
      // Anything below the new generation would be dropped by the client anyway.
      for (let index = waiting.length - 1; index >= 0; index -= 1) {
        if (waiting[index]!.generation < generation) {
          waitingBytes -= waiting[index]!.frame.byteLength;
          waiting.splice(index, 1);
        }
      }
      const frame = encodeServerFrame({ type: "flush", generation, itemId });
      if (frame) transmit(frame, false);
    },
    onMic(handler) {
      micHandler = handler;
    },
    onMute(handler) {
      muteHandler = handler;
      if (lastMuted !== undefined) guarded(() => handler(lastMuted!));
    },
    onPlayback(handler) {
      playbackHandler = handler;
    },
    onClose(handler) {
      closeHandlers.push(handler);
    },
    close: shut,
  };
}

/** The ticket from `Sec-WebSocket-Protocol: rakazo-live.v1, <ticket>`; undefined for any other offer. */
export function relayTicketFrom(header: string | string[] | undefined): string | undefined {
  if (typeof header !== "string") return undefined;
  const offered = header.split(",").map((token) => token.trim());
  const rest = offered.filter((token) => token !== LIVE_RELAY_PROTOCOL);
  const [ticket] = rest;
  if (offered.length !== 2 || rest.length !== 1 || !ticket) return undefined;
  return ticket.length <= MAX_TICKET_CHARS && TOKEN.test(ticket) ? ticket : undefined;
}

/**
 * Vendor-free WebSocket server for the live voice relay. The ticket arrives only in the
 * subprotocol offer, never in the URL, a log line or an error, and is redeemed once before the
 * socket is upgraded. A refused upgrade is answered with a status and no body.
 */
export function createLiveRelay<TRedeemed>(
  options: LiveRelayOptions<TRedeemed>,
  tuning: LiveRelayTuning = {},
): (req: IncomingMessage, socket: Duplex, head: Buffer) => void {
  const resolved: ResolvedTuning = {
    now: tuning.now ?? Date.now,
    delay: tuning.delay ?? abortableDelay,
  };
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_RELAY_PAYLOAD_BYTES,
    // Only the protocol name is selected; the ticket offered beside it is never echoed.
    handleProtocols: (protocols) =>
      protocols.has(LIVE_RELAY_PROTOCOL) ? LIVE_RELAY_PROTOCOL : false,
  });
  const ports = new Set<RelayPort>();
  options.signal.addEventListener(
    "abort",
    () => {
      for (const port of ports) port.close(1001, "Going away");
    },
    { once: true },
  );

  return (request, socket, head) => {
    // Until ws takes over the socket, a client reset during the ticket check would crash the process.
    const onError = (error: Error) => logSocketError("live relay upgrade socket error", error);
    socket.on("error", onError);
    const refuse = (status: number, text: string) =>
      socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);

    const url = new URL(request.url ?? "/", "http://relay");
    // A ticket in a URL would reach proxy logs, so a query string is never tolerated.
    if (url.pathname !== LIVE_RELAY_PATH || url.search) return refuse(404, "Not Found");
    if (options.signal.aborted) return refuse(503, "Service Unavailable");
    const origin = request.headers.origin;
    if (origin !== undefined && !options.isTrustedOrigin(origin)) return refuse(403, "Forbidden");
    const ticket = relayTicketFrom(request.headers["sec-websocket-protocol"]);
    if (!ticket) return refuse(400, "Bad Request");

    void options
      .redeem(ticket)
      .then((redeemed) => {
        if (redeemed === null) return refuse(401, "Unauthorized");
        if (options.signal.aborted) return refuse(503, "Service Unavailable");
        socket.off("error", onError);
        wss.handleUpgrade(request, socket, head, (ws) => {
          const port = createRelayPort(ws, resolved);
          ports.add(port);
          port.onClose(() => ports.delete(port));
          void options
            .attach(redeemed, port)
            .catch((error: unknown) => {
              logSocketError("live relay attach failed", error);
              port.emit({ type: "ended", reason: "provider_error" });
              port.close(1011, "Unavailable");
            })
            // The call ran to its end; whatever is left of the socket goes with it.
            .finally(() => port.close(1000, "Done"));
        });
      })
      .catch((error: unknown) => {
        logSocketError("live relay redeem failed", error);
        refuse(503, "Service Unavailable");
      });
  };
}
