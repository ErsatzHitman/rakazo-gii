import { byteLength, truncateUtf8 } from "../primitives/utf8.js";
import { OPTCHAT_LIMITS } from "./limits.js";
import type { NodeKey } from "./nodes.js";
import { nodeLabel } from "./nodes.js";

export const UNBUILT_LINE_TEXT = "(not summarized yet: zoom it)";

export const utf8Bytes = byteLength;

export function oneLine(text: string): string {
  return text.replace(/\r\n|\r|\n/g, " ");
}

/** One rendered view line, head and trailing newline included. */
export function viewLine(key: NodeKey, text: string | undefined): string {
  return `${nodeLabel(key)}|${oneLine(text ?? UNBUILT_LINE_TEXT)}\n`;
}

export function viewLineBytes(key: NodeKey, text: string | undefined): number {
  return utf8Bytes(viewLine(key, text));
}

/** The view's lines without the `<chat>` tags: a later render of a grown view starts with it. */
export function renderViewLines(
  lines: readonly NodeKey[],
  textOf: (key: NodeKey) => string | undefined,
): string {
  return lines.map((key) => viewLine(key, textOf(key))).join("");
}

export function renderView(
  lines: readonly NodeKey[],
  textOf: (key: NodeKey) => string | undefined,
): string {
  return `<chat>\n${renderViewLines(lines, textOf)}</chat>`;
}

export function lengthRuler(lineBytes: number = OPTCHAT_LIMITS.lineBytes): string {
  return "-".repeat(lineBytes);
}

export function fitsLine(text: string, lineBytes: number = OPTCHAT_LIMITS.lineBytes): boolean {
  return utf8Bytes(text) <= lineBytes;
}

/** The text of a merge whose two lines are short enough to be the node itself, without a call. */
export function mergeSource(first: string, second: string): string {
  return `${first}\n${second}`;
}

/** The fewest bytes wins; the earliest attempt wins a tie. */
export function shortestAttempt(attempts: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestBytes = Number.POSITIVE_INFINITY;
  for (const attempt of attempts) {
    const bytes = utf8Bytes(attempt);
    if (bytes < bestBytes) {
      best = attempt;
      bestBytes = bytes;
    }
  }
  return best;
}

/** The first `limitBytes` bytes of the text, never splitting a code point. */
export function cutAtLimit(text: string, limitBytes: number = OPTCHAT_LIMITS.lineBytes): string {
  return truncateUtf8(text, limitBytes);
}

/** A tool output clipped to its head and tail, `limitChars` characters in all. */
export function clipToolOutput(
  text: string,
  limitChars: number = OPTCHAT_LIMITS.toolOutputClipChars,
): string {
  if (text.length <= limitChars) return text;
  let head = Math.floor(limitChars / 2);
  let tail = limitChars - head;
  if (isHighSurrogate(text.charCodeAt(head - 1))) head -= 1;
  if (isLowSurrogate(text.charCodeAt(text.length - tail))) tail -= 1;
  return text.slice(0, head) + text.slice(text.length - tail);
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}
