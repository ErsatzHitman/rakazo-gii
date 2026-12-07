import { abortableDelay, deadlineSignal } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import type { CallLevels } from "./call-levels.js";

/**
 * Audio only: this is the part of the call the desktop app grants (its permission handler refuses
 * any request that includes video). The sample rate is left to the browser, which runs Opus at 48 kHz.
 */
export const LIVE_MIC_CONSTRAINTS = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
  video: false,
} satisfies MediaStreamConstraints;

export const DEFAULT_DATA_CHANNEL_LABEL = "events";
/** How long to wait for candidates before sending the offer as it is. */
const ICE_GATHER_MS = 2_000;
/** How long the media path may take to come up after the answer is applied. */
const CONNECT_MS = 10_000;
/** A transient `disconnected` often recovers by itself; past this it counts as lost. */
const DISCONNECT_GRACE_MS = 5_000;
const LEVEL_GAIN = 4;
const ANALYSER_FFT_SIZE = 256;

export interface LivePeer {
  /** The microphone gate: silence frames keep flowing while it is shut. */
  setMicEnabled(on: boolean): void;
  /** The remote audio element is muted until the call picks up. */
  setPlayback(on: boolean): void;
  /** Measured on demand, so nothing runs while no orb is mounted. */
  levels(): CallLevels;
  /** Called once when the connection failed, or stayed disconnected past the grace period. */
  onLost(callback: () => void): void;
  close(): void;
}

export interface LivePeerFactory {
  /** Resolves once the media path is connected. `exchange` trades the local offer for the answer. */
  open(input: {
    exchange(offerSdp: string): Promise<string>;
    signal: AbortSignal;
    dataChannelLabel?: string;
  }): Promise<LivePeer>;
}

/** The browser pieces the peer uses, so a test can stand in for them. */
export interface WebRtcEnv {
  newConnection(): RTCPeerConnection;
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  newAudio(): HTMLAudioElement;
  newAudioContext(): AudioContext | null;
}

export const browserWebRtcEnv: WebRtcEnv = {
  newConnection: () => new RTCPeerConnection(),
  getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
  newAudio: () => new Audio(),
  newAudioContext: () => {
    const Context =
      globalThis.AudioContext ??
      (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Context) return null;
    try {
      return new Context();
    } catch {
      // No audio context: the call still works, only the orb stays level.
      return null;
    }
  },
};

export function createWebRtcPeerFactory(env: WebRtcEnv = browserWebRtcEnv): LivePeerFactory {
  return { open: (input) => openWebRtcPeer(env, input) };
}

/** Resolves when `done` holds or the signal aborts, whichever is first. */
function until(
  target: EventTarget,
  type: string,
  done: () => boolean,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve) => {
    if (done() || signal.aborted) {
      resolve();
      return;
    }
    const finish = () => {
      target.removeEventListener(type, check);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const check = () => {
      if (done()) finish();
    };
    target.addEventListener(type, check);
    signal.addEventListener("abort", finish, { once: true });
  });
}

function rms(analyser: AnalyserNode | undefined, samples: Uint8Array<ArrayBuffer>): number {
  if (!analyser) return 0;
  analyser.getByteTimeDomainData(samples);
  let sum = 0;
  for (const sample of samples) sum += ((sample - 128) / 128) ** 2;
  return Math.min(1, Math.sqrt(sum / samples.length) * LEVEL_GAIN);
}

async function openWebRtcPeer(
  env: WebRtcEnv,
  input: Parameters<LivePeerFactory["open"]>[0],
): Promise<LivePeer> {
  const { exchange, signal, dataChannelLabel = DEFAULT_DATA_CHANNEL_LABEL } = input;
  signal.throwIfAborted();
  const stream = await env.getUserMedia(LIVE_MIC_CONSTRAINTS);
  const track = stream.getAudioTracks()[0];
  if (track) track.enabled = false;
  const connection = env.newConnection();
  const audio = env.newAudio();
  const context = env.newAudioContext();
  const inputAnalyser = context?.createAnalyser();
  const outputAnalyser = context?.createAnalyser();
  const samples = new Uint8Array(new ArrayBuffer(ANALYSER_FFT_SIZE));
  let lostHandler: (() => void) | undefined;
  let lost = false;
  let closed = false;
  let grace: AbortController | null = null;

  const markLost = () => {
    if (lost || closed) return;
    lost = true;
    lostHandler?.();
  };
  connection.addEventListener("connectionstatechange", () => {
    const state = connection.connectionState;
    if (state === "connected") {
      grace?.abort();
      grace = null;
    } else if (state === "failed") markLost();
    else if (state === "disconnected" && !grace) {
      const waiting = new AbortController();
      grace = waiting;
      void abortableDelay(DISCONNECT_GRACE_MS, waiting.signal).then(() => {
        if (!waiting.signal.aborted) markLost();
      });
    }
  });

  const peer: LivePeer = {
    setMicEnabled(on) {
      if (track) track.enabled = on;
    },
    setPlayback(on) {
      audio.muted = !on;
      if (on) void bestEffort("play live call audio", audio.play());
    },
    levels: () => ({
      input: rms(inputAnalyser, samples),
      output: rms(outputAnalyser, samples),
    }),
    onLost(callback) {
      lostHandler = callback;
      if (lost) callback();
    },
    close() {
      if (closed) return;
      closed = true;
      grace?.abort();
      connection.close();
      for (const each of stream.getTracks()) each.stop();
      audio.srcObject = null;
      void bestEffort("close live call audio", context?.close());
    },
  };

  try {
    if (inputAnalyser) {
      inputAnalyser.fftSize = ANALYSER_FFT_SIZE;
      context?.createMediaStreamSource(stream).connect(inputAnalyser);
    }
    if (track) connection.addTrack(track, stream);
    // The offer needs a data channel to carry its application section; nothing is sent on it.
    connection.createDataChannel(dataChannelLabel);
    audio.autoplay = true;
    audio.muted = true;
    connection.ontrack = (event) => {
      const remote = event.streams[0];
      if (!remote) return;
      audio.srcObject = remote;
      if (outputAnalyser) {
        outputAnalyser.fftSize = ANALYSER_FFT_SIZE;
        context?.createMediaStreamSource(remote).connect(outputAnalyser);
      }
    };
    void bestEffort("resume live call audio", context?.resume());

    await connection.setLocalDescription(await connection.createOffer());
    await until(
      connection,
      "icegatheringstatechange",
      () => connection.iceGatheringState === "complete",
      deadlineSignal(ICE_GATHER_MS, signal),
    );
    signal.throwIfAborted();
    const answer = await exchange(connection.localDescription?.sdp ?? "");
    signal.throwIfAborted();
    await connection.setRemoteDescription({ type: "answer", sdp: answer });
    const settle = deadlineSignal(CONNECT_MS, signal);
    await until(
      connection,
      "connectionstatechange",
      () => ["connected", "failed", "closed"].includes(connection.connectionState),
      settle,
    );
    signal.throwIfAborted();
    if (connection.connectionState !== "connected") {
      throw new Error("The live call did not connect.");
    }
    return peer;
  } catch (error) {
    peer.close();
    throw error;
  }
}
