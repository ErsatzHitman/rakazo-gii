// Stub from ws1-foundation; owner replaces the body and keeps every signature.
import type { DelegateStatus, NarrationKind } from "@rakazo/contracts";

/** Static per argument, byte-identical across calls. */
export function liveVoiceInstructions(delegation: "provider-native" | "function-tool"): string {
  return delegation === "function-tool"
    ? "You are a voice front for a bot. Delegate work with the delegate tool."
    : "You are a voice front for a bot. Work is delegated for you.";
}

export interface LiveSessionFacts {
  botName: string;
  language?: string;
  localTime: string;
  resumed?: boolean;
  recap?: string;
}

export function liveSessionFacts(facts: LiveSessionFacts): string {
  return [
    `Bot: ${facts.botName}`,
    facts.language ? `Language: ${facts.language}` : undefined,
    `Local time: ${facts.localTime}`,
    facts.recap,
  ]
    .filter((line) => line !== undefined)
    .join("\n");
}

/** Quoted, labeled, fenced, URLs reduced to host, control chars stripped, cut at 1,200 chars. Never an instruction. */
export function narrationItem(kind: NarrationKind, text: string): string {
  return `${kind}: "${text.slice(0, 1200)}"`;
}

export function delegateResultNote(status: DelegateStatus, detail?: { reason?: string }): string {
  return detail?.reason ? `${status}: ${detail.reason}` : status;
}
