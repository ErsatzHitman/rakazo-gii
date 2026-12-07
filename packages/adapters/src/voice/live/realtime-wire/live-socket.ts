import type { IncomingMessage } from "node:http";
import { deadlineSignal } from "@rakazo/core";
import WebSocket from "ws";

/** One JSON text socket to a provider. */
export interface LiveSocket {
  send(json: string): void;
  close(code?: number, reason?: string): void;
  readonly bufferedAmount: number;
  /** Text frames only; provider traffic is JSON. Frames that arrive before a handler is set are held. */
  onMessage(handler: (json: string) => void): void;
  /** Transport errors surface as 1006. */
  onClose(handler: (code: number, reason: string) => void): void;
}

export type LiveSocketFactory = (
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
) => Promise<LiveSocket>;

/** The provider answered the upgrade with an HTTP status instead of switching protocols. */
export class LiveSocketUpgradeError extends Error {
  constructor(
    readonly status: number,
    /** The parsed JSON body when the provider sent one. */
    readonly body: unknown,
  ) {
    super(`The live connection was refused (${status}).`);
    this.name = "LiveSocketUpgradeError";
  }
}

export const LIVE_SOCKET_MAX_PAYLOAD_BYTES = 4 * 1024 * 1024;
export const LIVE_SOCKET_CONNECT_DEADLINE_MS = 10_000;
const MAX_REFUSAL_BODY_BYTES = 8 * 1024;
const CLOSE_ABNORMAL = 1006;

function frameText(data: WebSocket.RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  return Buffer.from(data as ArrayBuffer).toString("utf8");
}

async function refusalBody(res: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of res) {
      const bytes = Buffer.from(chunk as Buffer);
      size += bytes.byteLength;
      if (size > MAX_REFUSAL_BODY_BYTES) return null;
      chunks.push(bytes);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

class WsLiveSocket implements LiveSocket {
  private messageHandler: ((json: string) => void) | undefined;
  private closeHandler: ((code: number, reason: string) => void) | undefined;
  private held: string[] = [];
  private closed: { code: number; reason: string } | undefined;
  private failed = false;

  constructor(private readonly ws: WebSocket) {
    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      const json = frameText(data);
      if (this.messageHandler) this.messageHandler(json);
      else this.held.push(json);
    });
    ws.on("error", () => {
      this.failed = true;
    });
    ws.on("close", (code, reason) => {
      this.closed = {
        code: this.failed ? CLOSE_ABNORMAL : code,
        reason: reason.toString("utf8"),
      };
      this.closeHandler?.(this.closed.code, this.closed.reason);
    });
  }

  get bufferedAmount(): number {
    return this.ws.bufferedAmount;
  }

  send(json: string): void {
    if (this.ws.readyState !== WebSocket.OPEN) throw new Error("The live socket is closed.");
    this.ws.send(json);
  }

  close(code?: number, reason?: string): void {
    if (this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) return;
    this.ws.close(code, reason);
  }

  onMessage(handler: (json: string) => void): void {
    this.messageHandler = handler;
    const held = this.held;
    this.held = [];
    for (const json of held) handler(json);
  }

  onClose(handler: (code: number, reason: string) => void): void {
    this.closeHandler = handler;
    if (this.closed) handler(this.closed.code, this.closed.reason);
  }
}

/** Opens a provider socket: 4 MiB frames at most, 10 s to connect, the headers on the upgrade. */
export const connectLiveSocket: LiveSocketFactory = (url, headers, signal) =>
  new Promise<LiveSocket>((resolve, reject) => {
    const deadline = deadlineSignal(LIVE_SOCKET_CONNECT_DEADLINE_MS, signal);
    const ws = new WebSocket(url, { headers, maxPayload: LIVE_SOCKET_MAX_PAYLOAD_BYTES });
    const settle = () => deadline.removeEventListener("abort", onAbort);
    const onAbort = () => {
      settle();
      ws.terminate();
      reject(deadline.reason instanceof Error ? deadline.reason : new Error("Connect aborted."));
    };
    if (deadline.aborted) {
      onAbort();
      return;
    }
    deadline.addEventListener("abort", onAbort, { once: true });
    ws.once("open", () => {
      settle();
      resolve(new WsLiveSocket(ws));
    });
    ws.once("unexpected-response", (_request, res) => {
      settle();
      void refusalBody(res).then((body) => {
        ws.terminate();
        reject(new LiveSocketUpgradeError(res.statusCode ?? 0, body));
      });
    });
    ws.once("error", (error) => {
      settle();
      reject(error);
    });
  });
