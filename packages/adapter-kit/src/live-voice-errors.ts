import type { LiveErrorCode } from "./live-voice.js";

/** An in-stream failure of a live session. Failures of open() reuse the voice account errors. */
export class LiveVoiceError extends Error {
  constructor(
    readonly code: LiveErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "LiveVoiceError";
  }
}

/** auth, quota, model_unavailable and closed end the call; the rest become notices. */
export function liveErrorIsFatal(code: LiveErrorCode): boolean {
  return code === "auth" || code === "quota" || code === "model_unavailable" || code === "closed";
}
