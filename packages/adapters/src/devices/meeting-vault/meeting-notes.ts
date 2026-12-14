import type { MeetingTurn } from "@rakazo/contracts";
import { truncatePlainText } from "@rakazo/core";

const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
const decisionLeads = [
  /^(?:we(?: have|['’]ve| all)?|the team) (?:decided|agreed) (?:not to|to|on|that|against) /i,
  /^it was (?:decided|agreed) (?:to|that) /i,
  /^(?:(?:the )?(?:final )?decision (?:is|was)|(?:final decision|decision|decided|agreed|approved):) /i,
];
const unresolved =
  /[?？؟]|\b(?:no decision|not yet|to disagree|undecided|pending|still open|to be (?:decided|confirmed)|tbd)\b|(?:\bnot|n['’]t) (?:decide|decided|agree|agreed|approve|approved|final|made)\b/i;

function decisionMention(sentence: string) {
  const lead = decisionLeads.find((pattern) => pattern.test(sentence));
  if (!lead || unresolved.test(sentence)) return false;
  const choice = sentence.replace(lead, "");
  return /[\p{L}\p{N}]/u.test(choice) && !/^(?:none|nothing|whether|maybe|perhaps)\b/i.test(choice);
}

export function inline(text: string) {
  return text
    .replace(/\s+/gu, " ")
    .replace(/[\\`*_{}[\]<>#|~&$@]|:(?=\/\/)|(?<=\bwww)\./gi, "\\$&");
}

export function turnTime(startMs: number) {
  const seconds = Math.floor(startMs / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function quote({ startMs, speaker }: MeetingTurn, sentence: string, limit: number) {
  const name = inline(speaker.trim() || "Speaker");
  const prefix = `[${turnTime(startMs)}] ${name}: “`;
  const text = inline(sentence);
  const room = Math.min(limit, 4096 - prefix.length - 1);
  const excerpt = text.length > room ? `${truncatePlainText(text, room - 1).trimEnd()}…` : text;
  return `${prefix}${excerpt}”`;
}

export function buildMeetingNotes(turns: readonly MeetingTurn[]): {
  summary: string;
  decisions: string[];
} {
  const decisions = new Map<string, string>();
  const highlights = new Map<string, MeetingTurn>();
  let window = -1;
  let best = "";
  for (const [index, turn] of turns.entries()) {
    // Give each stretch of the conversation a voice, even after a long opening monologue.
    const next = Math.floor((index * 8) / turns.length);
    if (next !== window) {
      window = next;
      best = "";
    }
    for (const { segment } of sentences.segment(turn.text)) {
      const sentence = segment.replace(/\s+/gu, " ").trim();
      if (!/[\p{L}\p{N}]/u.test(sentence) || highlights.has(sentence)) continue;
      if (decisions.size < 100 && decisionMention(sentence)) {
        const key = sentence.toLowerCase();
        if (!decisions.has(key)) decisions.set(key, quote(turn, sentence, 4096));
      }
      if (Math.min(sentence.length, 180) > best.length) {
        highlights.delete(best);
        highlights.set(sentence, turn);
        best = sentence;
      }
    }
  }

  const excerpts = [...highlights].map(([sentence, turn]) => quote(turn, sentence, 240));
  return { summary: excerpts.join("\n\n"), decisions: [...decisions.values()] };
}
