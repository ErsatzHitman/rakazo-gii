import { EventEmitter } from "node:events";
import type { Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import type { RelayPort } from "@rakazo/adapter-kit";
import type { LiveServerFrame } from "@rakazo/contracts";
import {
  decodeLiveAudioFrame,
  LIVE_RELAY_PATH,
  LIVE_RELAY_PROTOCOL,
  LiveServerFrameSchema,
} from "@rakazo/contracts";
import { deferred, flush } from "@rakazo/core/test-async";
import type { RawData } from "ws";
import WebSocket from "ws";
import type { LiveRelayOptions, LiveRelayTuning, RelaySocket } from "./live-relay.js";
import { createLiveRelay } from "./live-relay.js";

function audioOf(frame: Uint8Array): { generation: number; pcm: Uint8Array } {
  const decoded = decodeLiveAudioFrame(frame)!;
  return { generation: decoded.generation, pcm: new Uint8Array(decoded.pcm) };
}

/** A clock and a delay a test advances itself: nothing waits on a real timer. */
export class ManualRelayClock {
  private time = 0;
  private waits: Array<{ due: number; done: () => void }> = [];

  readonly now = () => this.time;

  readonly delay = (ms: number, signal: AbortSignal): Promise<void> => {
    if (signal.aborted) return Promise.resolve();
    const wait = deferred();
    const entry = { due: this.time + ms, done: wait.resolve };
    this.waits.push(entry);
    signal.addEventListener(
      "abort",
      () => {
        this.waits = this.waits.filter((other) => other !== entry);
        wait.resolve();
      },
      { once: true },
    );
    return wait.promise;
  };

  get tuning(): LiveRelayTuning {
    return { now: this.now, delay: this.delay };
  }

  /** Moves time forward, then lets everything that was waiting on it run. */
  async advance(ms: number): Promise<void> {
    this.time += ms;
    const due = this.waits.filter((entry) => entry.due <= this.time);
    this.waits = this.waits.filter((entry) => entry.due > this.time);
    for (const entry of due) entry.done();
    await flush();
  }
}

/** A socket that records what the relay does to it. Sends complete only when the test says so. */
export class FakeRelaySocket extends EventEmitter implements RelaySocket {
  readyState = 1;
  bufferedAmount = 0;
  readonly sent: Array<{ data: string | Uint8Array; binary: boolean }> = [];
  readonly pings: number[] = [];
  closedWith?: { code?: number; reason?: string };
  terminated = false;
  private completions: Array<(error?: Error) => void> = [];

  send(
    data: string | Uint8Array,
    options: { binary: boolean },
    callback?: (error?: Error) => void,
  ): void {
    this.sent.push({ data, binary: options.binary });
    if (callback) this.completions.push(callback);
  }

  ping(): void {
    this.pings.push(this.pings.length);
  }

  close(code?: number, reason?: string): void {
    this.closedWith ??= { code, reason };
    this.readyState = 2;
  }

  terminate(): void {
    this.terminated = true;
    this.finish();
  }

  /** The peer finished the close handshake, or the socket died. */
  finish(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit("close");
  }

  /** Tells the relay each pending send reached the kernel, or failed. */
  completeSends(error?: Error): void {
    for (const complete of this.completions.splice(0)) complete(error);
  }

  receiveText(value: unknown): void {
    this.emit(
      "message",
      Buffer.from(typeof value === "string" ? value : JSON.stringify(value)),
      false,
    );
  }

  receiveBinary(bytes: Uint8Array): void {
    this.emit("message", Buffer.from(bytes), true);
  }

  /** Server frames the relay sent as text, parsed against the contract. */
  frames(): LiveServerFrame[] {
    return this.sent
      .filter((entry) => !entry.binary)
      .map((entry) => LiveServerFrameSchema.parse(JSON.parse(entry.data as string)));
  }

  audio(): Array<{ generation: number; pcm: Uint8Array }> {
    return this.sent
      .filter((entry) => entry.binary)
      .map((entry) => audioOf(entry.data as Uint8Array));
  }
}

export interface FakeRelay {
  /** Every ticket the relay asked to redeem, in order. */
  redeemed: string[];
  /** The ports attach was handed, in order. */
  ports: RelayPort[];
  port: number;
  abort(): void;
  close(): Promise<void>;
}

export interface FakeRelayOptions<TRedeemed> {
  redeem?: (ticket: string) => Promise<TRedeemed | null>;
  attach?: (redeemed: TRedeemed, port: RelayPort) => Promise<void>;
  isTrustedOrigin?: (origin: string) => boolean;
  tuning?: LiveRelayTuning;
}

/** A loopback http server whose upgrades go to the relay, like the API process does. */
export async function startFakeRelay<TRedeemed = string>(
  options: FakeRelayOptions<TRedeemed> = {},
): Promise<FakeRelay> {
  const controller = new AbortController();
  const redeemed: string[] = [];
  const ports: RelayPort[] = [];
  const settings: LiveRelayOptions<TRedeemed> = {
    redeem: async (ticket) => {
      redeemed.push(ticket);
      return options.redeem ? options.redeem(ticket) : (ticket as TRedeemed);
    },
    attach: async (value, port) => {
      ports.push(port);
      if (options.attach) await options.attach(value, port);
      else await new Promise<void>((resolve) => port.onClose(resolve));
    },
    isTrustedOrigin: options.isTrustedOrigin ?? ((origin) => origin === "https://app.example.test"),
    signal: controller.signal,
  };
  const server: Server = createServer();
  const sockets = new Set<Socket>();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("upgrade", createLiveRelay(settings, options.tuning));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    redeemed,
    ports,
    port: (server.address() as AddressInfo).port,
    abort: () => controller.abort(),
    close: async () => {
      controller.abort();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

export interface FakeClientOptions {
  /** Defaults to the relay path. */
  path?: string;
  /** Defaults to the protocol plus this ticket; pass an array to offer something else. */
  ticket?: string;
  protocols?: string[];
  origin?: string;
}

function target(relay: { port: number }, path = LIVE_RELAY_PATH) {
  return `ws://127.0.0.1:${relay.port}${path}`;
}

/** The status an upgrade was refused with, and the length of the body it came with. */
export async function refusedUpgrade(
  relay: { port: number },
  options: FakeClientOptions = {},
): Promise<{ status: number; body: string }> {
  const socket = new WebSocket(target(relay, options.path), clientProtocols(options), {
    headers: options.origin ? { Origin: options.origin } : {},
  });
  return new Promise((resolve, reject) => {
    socket.on("unexpected-response", (_request, response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () =>
        resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString() }),
      );
    });
    socket.on("open", () => {
      socket.close();
      reject(new Error("the relay accepted an upgrade the test expected it to refuse"));
    });
    socket.on("error", () => undefined);
  });
}

function clientProtocols(options: FakeClientOptions): string[] {
  return options.protocols ?? [LIVE_RELAY_PROTOCOL, options.ticket ?? "fake-ticket"];
}

export interface FakeClient {
  socket: WebSocket;
  /** The subprotocol the server selected. */
  protocol: string;
  /** Server text frames, parsed against the contract. */
  frames: LiveServerFrame[];
  audio: Array<{ generation: number; pcm: Uint8Array }>;
  closed: Promise<{ code: number; reason: string }>;
  sendText(value: unknown): void;
  sendBinary(bytes: Uint8Array): void;
}

/** A client that records what the relay sends and can send anything back, valid or not. */
export async function connectFakeClient(
  relay: { port: number },
  options: FakeClientOptions = {},
): Promise<FakeClient> {
  const socket = new WebSocket(target(relay, options.path), clientProtocols(options), {
    headers: options.origin ? { Origin: options.origin } : {},
  });
  const frames: LiveServerFrame[] = [];
  const audio: Array<{ generation: number; pcm: Uint8Array }> = [];
  socket.on("message", (data: RawData, isBinary: boolean) => {
    if (isBinary) audio.push(audioOf(data as Buffer));
    else frames.push(LiveServerFrameSchema.parse(JSON.parse(String(data))));
  });
  const closed = new Promise<{ code: number; reason: string }>((resolve) =>
    socket.on("close", (code, reason) => resolve({ code, reason: reason.toString() })),
  );
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
    socket.once("unexpected-response", (_request, response) =>
      reject(new Error(`upgrade refused with ${response.statusCode}`)),
    );
  });
  return {
    socket,
    protocol: socket.protocol,
    frames,
    audio,
    closed,
    sendText: (value) => socket.send(typeof value === "string" ? value : JSON.stringify(value)),
    sendBinary: (bytes) => socket.send(bytes, { binary: true }),
  };
}
