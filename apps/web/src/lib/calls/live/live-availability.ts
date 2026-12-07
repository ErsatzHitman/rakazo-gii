import type { VoiceStatus } from "@rakazo/contracts";

/** What the server told this client about a live call it may start. */
export interface LiveCallStart {
  dataChannelLabel?: string;
}

/** Live is offered by the server and this browser can run it. Flags only, never a provider id. */
export function liveCallAvailable(status: VoiceStatus | null | undefined): boolean {
  const live = status?.live;
  if (!live?.available || !live.transports.includes("webrtc")) return false;
  return (
    typeof globalThis.RTCPeerConnection === "function" &&
    typeof globalThis.navigator?.mediaDevices?.getUserMedia === "function"
  );
}

/** The live call to start with this status, or undefined to keep the turn-based call. */
export function liveCallStart(status: VoiceStatus | null | undefined): LiveCallStart | undefined {
  if (!liveCallAvailable(status)) return undefined;
  return { dataChannelLabel: status?.live?.dataChannelLabel };
}
