import { ClientError } from "@rakazo/core";

/** Live voice is not wired on this server, so its procedures do not exist for the caller. */
export class LiveVoiceUnavailableError extends ClientError {
  constructor() {
    super("NOT_FOUND", "Live voice is unavailable");
    this.name = "LiveVoiceUnavailableError";
  }
}

/** Starts are counted per member; past the limit the member waits for the window to pass. */
export class LiveStartRateLimitedError extends ClientError {
  constructor() {
    super("TOO_MANY_REQUESTS", "Too many attempts. Try again in a few minutes.");
    this.name = "LiveStartRateLimitedError";
  }
}

/** The member has not approved sending live voice to the provider that would receive it. */
export class LiveConsentRequiredError extends ClientError {
  constructor() {
    super("FORBIDDEN", "Review voice data sharing before continuing.", "AI_CONSENT_REQUIRED");
    this.name = "LiveConsentRequiredError";
  }
}

/** The member's own provider account refused the call (rejected key, no credit left). */
export class LiveProviderRefusedError extends ClientError {
  constructor(message: string, code?: string, options?: ErrorOptions) {
    super("FORBIDDEN", message, code ?? "FORBIDDEN", options);
    this.name = "LiveProviderRefusedError";
  }
}

/** The provider could not be reached or would not open a session, which the caller cannot fix. */
export class LiveProviderUnavailableError extends ClientError {
  constructor(options?: ErrorOptions) {
    super(
      "SERVICE_UNAVAILABLE",
      "The voice service is not responding. Try again in a moment.",
      "SERVICE_UNAVAILABLE",
      options,
    );
    this.name = "LiveProviderUnavailableError";
  }
}

/** The member's previous live call did not finish ending in time. */
export class LiveBusyError extends ClientError {
  constructor() {
    super("CONFLICT", "Another live call is still ending. Try again.", "LIVE_BUSY");
    this.name = "LiveBusyError";
  }
}

/** A relay ticket works once: a second attempt, on any instance, is refused. */
export class LiveTicketReusedError extends ClientError {
  constructor() {
    super("CONFLICT", "That live call already started.", "LIVE_TICKET_USED");
    this.name = "LiveTicketReusedError";
  }
}

/** The call id cannot fit in a relay ticket. */
export class LiveCallIdTooLongError extends ClientError {
  constructor() {
    super("BAD_REQUEST", "That call id is too long.");
    this.name = "LiveCallIdTooLongError";
  }
}
