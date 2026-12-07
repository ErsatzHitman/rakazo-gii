import type { MessageBlock, NarrationKind } from "@rakazo/contracts";
import { isQuestionAskBlock } from "../../asks/ask-kind.js";
import { sliceWellFormed } from "../../primitives/utf8.js";
import { isApprovalAskBlock, isSecretAskBlock } from "../../runs/action-approval.js";
import { isRunWorking } from "../../runs/run-state.js";
import type {
  LiveThreadMessage,
  LiveThreadRun,
  LiveThreadSnapshot,
} from "../../threads/thread-snapshot-events.js";
import { textDigest } from "../call-nonce.js";
import { speechFromBlocks } from "../speech-text.js";

export interface VoiceUpdate {
  key: string;
  kind: NarrationKind;
  text: string;
  runId?: string;
  /** Eligible for task.say via the queue; every update is also sent silently. */
  speak: boolean;
}

export interface VoiceUpdateLedger {
  has(key: string): boolean;
  add(key: string): void;
}

export function createVoiceUpdateLedger(): VoiceUpdateLedger {
  const keys = new Set<string>();
  return { has: (key) => keys.has(key), add: (key) => void keys.add(key) };
}

/** A spoken result or ask stops here and points at the chat for the rest. */
export const VOICE_UPDATE_MAX_CHARS = 1200;
/** A status line is one short phrase. */
export const VOICE_STATUS_MAX_CHARS = 60;
const REST_IN_CHAT = "The rest is in the chat.";
/** Static on purpose: what needs the screen is never put into words. */
const SCREEN_TEXT = "This needs you on screen.";
const FAILURE_TEXT = "The work did not finish. The details are in the chat.";
const HEARTBEAT_TEXT = "The work is still running.";

/** Blocks a result may be read from. Cards, files, apps and credentials never are. */
const RESULT_BLOCK_KINDS = new Set(["text", "subagent", "cloud_agent"]);

/** Lower goes first: what the person must act on, then what the work produced, then chatter. */
export const NARRATION_PRIORITY: Record<NarrationKind, number> = {
  failure: 0,
  ask: 0,
  screen: 0,
  result: 1,
  status: 2,
  heartbeat: 3,
};

/**
 * What the call should tell the voice model about the thread, from the reduced snapshots. It is
 * level-triggered: it reads what `next` shows now and drops what the ledger already holds, so a
 * progress event the stream lost or a reconnect never leaves the model uninformed or repeating.
 *
 * A run belongs to the call when the user message that started it carries `callId`. Content the
 * thread held when the session began (the first snapshot, or messages at or below `sinceSeq`, the
 * thread's highest message seq then) is recorded as already told and never spoken. An ask or a
 * screen request is the exception: someone still has to answer it, so it is told once per ledger.
 * Approval, secret and takeover asks become kind "screen" with no ask text.
 */
export function voiceUpdates(
  prev: LiveThreadSnapshot | null,
  next: LiveThreadSnapshot,
  options: { callId: string; sinceSeq: number; ledger: VoiceUpdateLedger },
): VoiceUpdate[] {
  const { ledger, sinceSeq } = options;
  const updates: VoiceUpdate[] = [];
  /** What the ledger has not told yet. The first snapshot's work was told to whoever started the session. */
  const tell = (candidates: readonly VoiceUpdate[]): VoiceUpdate[] => {
    const fresh = candidates.filter((candidate) => !ledger.has(candidate.key));
    for (const candidate of fresh) ledger.add(candidate.key);
    const spoken = fresh.filter(
      (candidate) => prev !== null || candidate.kind === "ask" || candidate.kind === "screen",
    );
    updates.push(...spoken);
    return spoken;
  };
  for (const runId of callRunIds(next, options.callId)) {
    const run = runOf(next, runId);
    const messages = next.messages.filter((message) => message.runId === runId);
    const durable = messages.filter((message) => !isLiveRow(message));
    const found: VoiceUpdate[] = [];

    if (run?.status === "failed") found.push(update("failure", FAILURE_TEXT, runId));
    found.push(...waitingUpdates(run, durable, runId));
    for (const message of durable) {
      if (message.role !== "bot" || (message.seq !== undefined && message.seq <= sinceSeq))
        continue;
      if (message.blocks.some(unansweredAsk)) continue;
      const text = resultText(message.blocks);
      if (text) found.push(update("result", text, runId, message.id));
    }
    const told = tell(found);
    // A run that has something more urgent to say needs no status line this time.
    if (run && isRunWorking(run.status) && told.length === 0) {
      const status = statusText(messages);
      tell([
        status
          ? update("status", status, runId)
          : update("heartbeat", HEARTBEAT_TEXT, runId, "working"),
      ]);
    }
  }
  return updates.sort((a, b) => NARRATION_PRIORITY[a.kind] - NARRATION_PRIORITY[b.kind]);
}

/** The key names the run, the kind and the message it speaks of, or a hash of the text when none does. */
function update(kind: NarrationKind, text: string, runId: string, messageId?: string): VoiceUpdate {
  const key = `${runId}:${kind}:${messageId ?? textDigest(text)}`;
  return { key, kind, text, runId, speak: kind !== "heartbeat" };
}

function callRunIds(snapshot: LiveThreadSnapshot, callId: string): Set<string> {
  const ids = new Set<string>();
  for (const message of snapshot.messages) {
    if (message.role === "user" && message.callId === callId && message.runId) {
      ids.add(message.runId);
    }
  }
  return ids;
}

function runOf(snapshot: LiveThreadSnapshot, runId: string): LiveThreadRun | undefined {
  return snapshot.run?.id === runId
    ? snapshot.run
    : snapshot.activeRuns?.find((run) => run.id === runId);
}

/** Streamed rows the reducer builds from progress, tool and helper events. */
function isLiveRow(message: LiveThreadMessage): boolean {
  return message.id.startsWith("progress:") || message.id.startsWith("subagent:");
}

function unansweredAsk(block: MessageBlock): boolean {
  return block.kind === "ask" && block.status !== "answered";
}

function waitingUpdates(
  run: LiveThreadRun | undefined,
  messages: readonly LiveThreadMessage[],
  runId: string,
): VoiceUpdate[] {
  if (run?.status === "waiting_takeover") {
    return [update("screen", SCREEN_TEXT, runId, messages.at(-1)?.id ?? "takeover")];
  }
  if (run?.status !== "waiting_input") return [];
  const message = messages.findLast((candidate) => candidate.blocks.some(unansweredAsk));
  if (!message) return [];
  const asks = message.blocks.filter(unansweredAsk);
  const needsScreen = asks.some(
    (block) => isSecretAskBlock(block) || isApprovalAskBlock(block) || !isQuestionAskBlock(block),
  );
  if (needsScreen) return [update("screen", SCREEN_TEXT, runId, message.id)];
  return [update("ask", askText(asks), runId, message.id)];
}

function askText(asks: readonly MessageBlock[]): string {
  const parts: string[] = [];
  for (const block of asks) {
    if (block.kind !== "ask") continue;
    parts.push(block.text.trim());
    const labels = (block.actions ?? []).map((action) => action.label.trim()).filter(Boolean);
    if (labels.length > 0) parts.push(`Options: ${labels.join(", ")}.`);
  }
  return capped(parts.filter(Boolean).join(" "));
}

function resultText(blocks: readonly MessageBlock[]): string {
  const spoken = speechFromBlocks(blocks.filter((block) => RESULT_BLOCK_KINDS.has(block.kind)));
  return capped(spoken.replace(/\s+/g, " ").trim());
}

/** Cut so the text, with its pointer to the chat, fits `VOICE_UPDATE_MAX_CHARS`. */
function capped(text: string): string {
  if (text.length <= VOICE_UPDATE_MAX_CHARS) return text;
  const room = VOICE_UPDATE_MAX_CHARS - REST_IN_CHAT.length - 1;
  return `${sliceWellFormed(text, room).trimEnd()} ${REST_IN_CHAT}`;
}

/** The newest live row's phrase: progress text, a tool step label, or a helper's progress or report. */
function statusText(messages: readonly LiveThreadMessage[]): string | undefined {
  for (const message of messages.filter(isLiveRow).reverse()) {
    for (const block of [...message.blocks].reverse()) {
      const phrase = blockStatus(block);
      if (phrase) return statusLine(phrase);
    }
  }
  return undefined;
}

function blockStatus(block: MessageBlock): string | undefined {
  if (block.kind === "progress") return block.shown ? undefined : block.text;
  if (block.kind === "steps") return block.steps.at(-1)?.label;
  if (block.kind === "subagent") return block.progress || block.report?.summary;
  return undefined;
}

function statusLine(text: string): string | undefined {
  const line = text.replace(/\s+/g, " ").trim();
  if (!line) return undefined;
  return line.length <= VOICE_STATUS_MAX_CHARS
    ? line
    : `${sliceWellFormed(line, VOICE_STATUS_MAX_CHARS).trimEnd()}…`;
}
