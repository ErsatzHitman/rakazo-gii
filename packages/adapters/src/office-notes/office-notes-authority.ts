import { isQuestionAskBlock } from "@rakazo/core";
import { storedMessageBlocks } from "@rakazo/db";
import type { RunContext } from "../runs/assembly/run-context.js";
import type { Note, Writer } from "./office-notes.js";
import { normalizedText, tokens } from "./office-notes.js";

/** What counts as the owner speaking in this run. Nothing a tool returned is ever in it. */
export interface NotesAuthority {
  /** The owner's own chat turn: not a routine, webhook, channel, bot message or helper. */
  ownerRun: boolean;
  /** The owner's own message and their answers to this run's own questions. */
  words: string;
}

const NO_AUTHORITY: NotesAuthority = { ownerRun: false, words: "" };

/**
 * Judged from the run's own rows, so a resumed attempt gets the same answer as the first. A run
 * that already read outside text still has the owner's words: they are not in what it read.
 */
export async function loadNotesAuthority(ctx: RunContext): Promise<NotesAuthority> {
  const { run, source } = ctx;
  if (!source.ownerStartedRun || run.trigger === "routine" || source.messagingChannelRun)
    return NO_AUTHORITY;
  const [message, answers] = await Promise.all([ctx.trust.loadOwnerWords(), answeredCardText(ctx)]);
  return { ownerRun: true, words: [message, answers].filter(Boolean).join("\n") };
}

/** The owner's answers to this run's own question cards. */
async function answeredCardText(ctx: RunContext): Promise<string> {
  const cards = await ctx.deps.prisma.message.findMany({
    where: { runId: ctx.runId, threadId: ctx.run.threadId, botId: ctx.run.botId, role: "bot" },
    select: { id: true, blocks: true },
  });
  return cards
    .flatMap((card) => storedMessageBlocks(card))
    .flatMap((block) =>
      block.kind === "ask" &&
      isQuestionAskBlock(block) &&
      block.status === "answered" &&
      block.answer
        ? [block.answer]
        : [],
    )
    .join("\n");
}

/** Whether the owner's words hold every word of a value, so the owner told it. */
export function wordsContain(words: string, value: string): boolean {
  const have = new Set(tokens(words));
  const need = tokens(value);
  return need.length > 0 && need.every((token) => have.has(token));
}

export function writerFor(authority: NotesAuthority, today: string): Writer {
  return {
    today,
    pins: (value) => authority.ownerRun && wordsContain(authority.words, value),
  };
}

/** Words are long enough to name someone by; shorter ones are too common. */
const NAME_TOKEN_MIN = 3;

/**
 * Whether the owner's words name this entry: a person by a name or an email, a meeting by its
 * title, a commitment by who it involves or enough of what it is.
 */
export function ownerNamed(words: string, note: Note, emails: readonly string[] = []): boolean {
  const have = new Set(tokens(words));
  const lowered = normalizedText(words);
  const named = (text: string | undefined) =>
    tokens(text ?? "").some((token) => token.length >= NAME_TOKEN_MIN && have.has(token));
  const { fields } = note;
  if (note.kind === "person")
    return named(fields.name?.value) || emails.some((email) => lowered.includes(email));
  if (note.kind === "meeting") return named(fields.title?.value);
  const what = tokens(fields.what?.value ?? "").filter((token) => token.length >= 4);
  const overlap = what.filter((token) => have.has(token)).length;
  const involved = [fields.owes?.value, fields.to?.value].filter((party) => party !== "owner");
  return (
    involved.some((party) => named(party)) || (what.length > 0 && overlap / what.length >= 0.5)
  );
}
