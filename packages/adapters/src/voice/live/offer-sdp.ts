import { LiveVoiceError } from "@rakazo/adapter-kit";
import { MAX_LIVE_ANSWER_SDP_CHARS, MAX_LIVE_OFFER_SDP_CHARS } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";

const ALLOWED_MEDIA = new Set(["audio", "application"]);

function refuse(message: string): never {
  throw new ClientError("BAD_REQUEST", message);
}

/**
 * A browser offer for a voice call: v=0, at least one audio section, and nothing but audio and
 * the data channel section (no video). Checked by length before it is split.
 */
export function validateOfferSdp(sdp: string): void {
  if (sdp.length > MAX_LIVE_OFFER_SDP_CHARS) refuse("The call offer is too large.");
  if (!sdp.startsWith("v=0")) refuse("The call offer is not valid.");
  const media = sdp
    .split(/\r?\n/)
    .filter((line) => line.startsWith("m="))
    .map((line) => line.slice(2).split(" ", 1)[0]);
  if (!media.includes("audio")) refuse("The call offer has no audio.");
  if (media.some((kind) => !ALLOWED_MEDIA.has(kind ?? ""))) {
    refuse("The call offer may only carry audio.");
  }
}

/** The provider's answer must start with v=0 and stay within the answer cap. */
export function validateAnswerSdp(sdp: string): void {
  if (sdp.length > MAX_LIVE_ANSWER_SDP_CHARS) {
    throw new LiveVoiceError("protocol", "The provider's answer is too large.");
  }
  if (!sdp.startsWith("v=0")) {
    throw new LiveVoiceError("protocol", "The provider's answer is not valid.");
  }
}
