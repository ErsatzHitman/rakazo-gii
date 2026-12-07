import { sliceWellFormed } from "@rakazo/core";

const TOOL_CALL_ID = /^[A-Za-z0-9_-]{1,100}$/;
const MAX_REQUEST_CHARS = 4000;
const MAX_REMEMBERED = 1024;

/** Dedupes tool calls and delegations by the provider's id. A provider may deliver one call twice. */
export class ToolCallLedger {
  private readonly claimed = new Set<string>();

  /** True the first time a well-formed id is claimed; false for a repeat or a malformed id. */
  claim(callId: string): boolean {
    if (!TOOL_CALL_ID.test(callId) || this.claimed.has(callId)) return false;
    if (this.claimed.size >= MAX_REMEMBERED) {
      const oldest = this.claimed.values().next().value;
      if (oldest !== undefined) this.claimed.delete(oldest);
    }
    this.claimed.add(callId);
    return true;
  }
}

/**
 * The request of a delegate call: a JSON string or an object, trimmed and cut at 4,000 characters.
 * Undefined when the arguments do not carry a string request. The text is untrusted.
 */
export function parseDelegateArguments(raw: unknown): { request: string } | undefined {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const { request } = value as { request?: unknown };
  if (typeof request !== "string") return undefined;
  return { request: sliceWellFormed(request.trim(), MAX_REQUEST_CHARS) };
}
