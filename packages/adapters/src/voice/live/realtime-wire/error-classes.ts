import type { LiveErrorCode, LiveEvent } from "@rakazo/adapter-kit";
import { sliceWellFormed } from "@rakazo/core";

/** The error object of a provider's `error` event. */
export interface WireError {
  code?: unknown;
  type?: unknown;
  message?: unknown;
}

export interface WireErrorClass {
  code: LiveErrorCode;
  fatal: boolean;
  /** Scrubbed of keys and cut short. */
  message: string;
}

const MAX_MESSAGE_CHARS = 300;
const REDACTED = "[redacted]";
/** Key-shaped tokens that appear in provider messages even when we do not hold them. */
const KEY_SHAPED = /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{6,}|Bearer\s+[A-Za-z0-9._~+/=-]{8,}/g;

/** Removes the given secrets and anything shaped like an API key from text. */
export function scrubSecrets(text: string, secrets: readonly string[] = []): string {
  let clean = text;
  for (const secret of secrets) {
    if (secret.length >= 4) clean = clean.split(secret).join(REDACTED);
  }
  return clean.replace(KEY_SHAPED, REDACTED);
}

/** The same scrub for a parsed JSON body about to be put in an error message. */
export function scrubBody(body: unknown, secrets: readonly string[]): unknown {
  if (body === null || body === undefined) return body;
  try {
    return JSON.parse(scrubSecrets(JSON.stringify(body), secrets));
  } catch {
    return null;
  }
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * How a provider `error` event ends or does not end the call. A rejected key, spent quota or an
 * unknown model end it, a rate limit is a notice, and a cancel that found nothing to cancel is
 * noise. Everything else is reported and the call goes on.
 */
export function classifyWireError(
  error: WireError,
  secrets: readonly string[] = [],
): WireErrorClass | "ignore" {
  const code = text(error.code);
  const type = text(error.type);
  const message = sliceWellFormed(
    scrubSecrets(text(error.message) ?? "The provider reported an error.", secrets),
    MAX_MESSAGE_CHARS,
  );
  if (code === "response_cancel_not_active") return "ignore";
  if (code === "invalid_api_key" || type === "authentication_error") {
    return { code: "auth", fatal: true, message };
  }
  if (code === "insufficient_quota") return { code: "quota", fatal: true, message };
  if (code === "model_not_found") return { code: "model_unavailable", fatal: true, message };
  if (code === "rate_limit_exceeded") return { code: "rate_limited", fatal: false, message };
  return { code: "provider", fatal: false, message };
}

/** The event a provider `error` becomes, or undefined when it is ignored. */
export function wireErrorEvent(
  error: WireError,
  secrets: readonly string[] = [],
): LiveEvent | undefined {
  const classed = classifyWireError(error, secrets);
  if (classed === "ignore") return undefined;
  if (classed.fatal) {
    return { type: "error", fatal: true, code: classed.code, message: classed.message };
  }
  return { type: "notice", code: classed.code === "rate_limited" ? "rate_limited" : "provider" };
}
