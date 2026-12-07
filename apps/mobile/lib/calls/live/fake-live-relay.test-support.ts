import type { LiveClientEvent, LiveServerFrame } from "@rakazo/contracts";
import { encodeLiveAudioFrame } from "@rakazo/contracts";
import { vi } from "vitest";
import type { RelayConnection, RelayHandlers } from "./live-relay";
import type { VoiceRoute, VoiceStreamEvents, VoiceStreamPort } from "./voice-stream";

/** The React Native socket as far as the relay client uses it. */
export class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  binaryType = "blob";
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readonly sent: Array<string | Uint8Array> = [];
  closeCode: number | undefined;

  constructor(
    readonly url: string,
    readonly protocols: string[],
    readonly options: { headers: Record<string, string> },
  ) {
    FakeWebSocket.instances.push(this);
  }

  send(data: string | Uint8Array) {
    this.sent.push(data);
  }

  close(code?: number) {
    this.closeCode = code;
    this.readyState = 3;
  }

  /** The server accepted the upgrade. */
  open() {
    this.readyState = 1;
    this.onopen?.();
  }

  receiveFrame(frame: LiveServerFrame) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }

  receiveText(text: string) {
    this.onmessage?.({ data: text });
  }

  receiveAudio(generation: number, pcm: Uint8Array) {
    const frame = encodeLiveAudioFrame(generation, pcm);
    this.onmessage?.({
      data: frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.length),
    });
  }

  /** The server or network ended the socket. */
  drop() {
    this.readyState = 3;
    this.onclose?.();
  }

  textFrames(): unknown[] {
    return this.sent
      .filter((data): data is string => typeof data === "string")
      .map((text) => JSON.parse(text));
  }

  binaryFrames(): Uint8Array[] {
    return this.sent.filter((data): data is Uint8Array => typeof data !== "string");
  }
}

/** One relay connection as the driver sees it. */
export type FakeRelayConnection = RelayConnection & {
  handlers: RelayHandlers;
  options: { path: string; ticket: string; apiBase: string; signal: AbortSignal };
  mic: Uint8Array[];
  mutes: boolean[];
  reports: Array<{ generation: number; playedMs: number }>;
  closed: boolean;
  event(event: LiveClientEvent): void;
};

/** A stand-in for `connectRelay` that records what the driver sends and lets a test play the server. */
export function fakeRelay() {
  const connections: FakeRelayConnection[] = [];
  const connect = vi.fn((options: FakeRelayConnection["options"], handlers: RelayHandlers) => {
    const connection: FakeRelayConnection = {
      handlers,
      options,
      mic: [],
      mutes: [],
      reports: [],
      closed: false,
      sendMic: (pcm) => void connection.mic.push(pcm),
      mute: (muted) => void connection.mutes.push(muted),
      playbackReport: (generation, playedMs) =>
        void connection.reports.push({ generation, playedMs }),
      close: () => {
        connection.closed = true;
      },
      event: (event) => handlers.onEvent(event),
    };
    connections.push(connection);
    return connection;
  });
  return { connect, connections, last: () => connections[connections.length - 1]! };
}

/** The native audio engine: a test plays the microphone and reads what was queued for playback. */
export function fakeVoiceStream(
  start: { echoCancellation: boolean; route: VoiceRoute } = {
    echoCancellation: true,
    route: "speaker",
  },
) {
  const listeners = new Map<string, Set<(payload: never) => void>>();
  const stream = {
    start: vi.fn(async () => start),
    stop: vi.fn(async () => undefined),
    setMicMuted: vi.fn(),
    enqueuePlayback: vi.fn(),
    flush: vi.fn((_generation: number) => 0),
    on: vi.fn((event: string, listener: (payload: never) => void) => {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
      return () => set.delete(listener);
    }),
  };
  return {
    stream: stream as unknown as VoiceStreamPort,
    mock: stream,
    emit<E extends keyof VoiceStreamEvents>(event: E, payload: VoiceStreamEvents[E]) {
      for (const listener of [...(listeners.get(event) ?? [])]) listener(payload as never);
    },
    listenerCount: (event: string) => listeners.get(event)?.size ?? 0,
  };
}
