import { LIVE_AUDIO_SAMPLE_RATE } from "@rakazo/contracts";
import { requireOptionalNativeModule } from "expo-modules-core";

/** The version of the native module's JS-visible API this wrapper speaks. */
export const LIVE_STREAM_API_VERSION = 1;

export type VoiceRoute = "speaker" | "receiver" | "bluetooth" | "wired" | "other";

/** Native events with their payloads, as the module sends them (audio is base64 on the bridge). */
type NativeEvents = {
  onMicPcm: { pcm: string; seq: number };
  onLevel: { mic: number; out: number };
  onPlayback: { state: "playing" | "idle"; generation: number; playedMs: number };
  onRoute: { route: VoiceRoute; echoCancellation: boolean };
  onInterruption: { state: "began" | "ended" };
  onError: { code: "engine" | "capture" | "playback"; message: string };
};

type NativeVoiceStream = {
  getCapabilities(): { apiVersion: number; echoCancellation: boolean; sampleRate: number };
  start(options: {
    chunkMs: number;
    prebufferMs: number;
  }): Promise<{ echoCancellation: boolean; route: VoiceRoute }>;
  stop(): Promise<void>;
  setMicMuted(muted: boolean): void;
  enqueuePlayback(pcmBase64: string, generation: number): void;
  flush(generation: number): number;
  addListener(event: keyof NativeEvents, listener: (payload: never) => void): { remove(): void };
};

export type VoiceStreamEvents = Omit<NativeEvents, "onMicPcm"> & {
  /** One chunk of microphone audio: raw PCM16 mono 24 kHz. */
  onMicPcm: { pcm: Uint8Array; seq: number };
};

/** The native duplex audio engine, with bytes in and out instead of base64. */
export type VoiceStreamPort = {
  /** Starts capture and playback; the microphone may be live from the first chunk. */
  start(options: {
    chunkMs: number;
    prebufferMs: number;
  }): Promise<{ echoCancellation: boolean; route: VoiceRoute }>;
  stop(): Promise<void>;
  /** No microphone chunk is delivered after this returns. */
  setMicMuted(muted: boolean): void;
  enqueuePlayback(pcm: Uint8Array, generation: number): void;
  /** Drops queued audio below `generation`; returns the milliseconds rendered of what it ended. */
  flush(generation: number): number;
  on<E extends keyof VoiceStreamEvents>(
    event: E,
    listener: (payload: VoiceStreamEvents[E]) => void,
  ): () => void;
};

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(base64, "base64"));
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Wraps the native module; null unless it speaks exactly this API version at 24 kHz. */
export function wrapVoiceStream(native: NativeVoiceStream | null): VoiceStreamPort | null {
  if (!native) return null;
  try {
    const capabilities = native.getCapabilities();
    if (
      capabilities.apiVersion !== LIVE_STREAM_API_VERSION ||
      capabilities.sampleRate !== LIVE_AUDIO_SAMPLE_RATE
    )
      return null;
  } catch {
    return null;
  }
  return {
    start: (options) => native.start(options),
    stop: () => native.stop(),
    setMicMuted: (muted) => native.setMicMuted(muted),
    enqueuePlayback: (pcm, generation) => native.enqueuePlayback(bytesToBase64(pcm), generation),
    flush: (generation) => native.flush(generation),
    on: (event, listener) => {
      const handle =
        event === "onMicPcm"
          ? (payload: NativeEvents["onMicPcm"]) =>
              (listener as (payload: VoiceStreamEvents["onMicPcm"]) => void)({
                pcm: base64ToBytes(payload.pcm),
                seq: payload.seq,
              })
          : (listener as (payload: unknown) => void);
      const subscription = native.addListener(event, handle);
      return () => subscription.remove();
    },
  };
}

/** Null when the build has no voice stream module or an older or newer API: the call stays turn-based. */
export const nativeVoiceStream: VoiceStreamPort | null = wrapVoiceStream(
  requireOptionalNativeModule<NativeVoiceStream>("RakazoVoiceStream"),
);

/** Asks for the microphone, which the live call needs before any provider session exists. */
export async function requestMicPermission(): Promise<boolean> {
  // Loaded when a call asks, so screens that only look for the module never pull in the audio stack.
  const { AudioModule } = await import("expo-audio");
  return (await AudioModule.requestRecordingPermissionsAsync()).granted;
}
