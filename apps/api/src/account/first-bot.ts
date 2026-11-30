import type { Actor, Bot } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { ensureChief, SpaceDeletionInProgressError } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";

export type FirstBotDeps = {
  prisma: PrismaClient;
  /** Reads a bot as the actor sees it, so a new Chief can be greeted. */
  getBot: (actor: Actor, botId: string) => Promise<Bot>;
  /** Starts a new bot's intro run, which asks what it is for when a model is set up. */
  introduce: (actor: Actor, bot: Bot) => Promise<void>;
  /** Posts the focus choice while the thread is still idle and no intro run asks instead. */
  promptFocus: (actor: Actor, botId: string) => Promise<void>;
  /** Folds the Space's other bots into the Chief. */
  consolidate: (actor: Actor, chiefId: string) => Promise<void>;
};

/**
 * Gives a Space its assistant before a listing reads it. A Space being deleted keeps listing as it
 * is and gets no new assistant.
 */
export async function ensureFirstBotUnlessDeleting(
  deps: FirstBotDeps,
  actor: Actor,
): Promise<void> {
  try {
    await ensureFirstBot(deps, actor);
  } catch (error) {
    if (!(error instanceof SpaceDeletionInProgressError)) throw error;
  }
}

/**
 * The actor's Space's Chief of Staff, made if the Space has none. Whoever makes it greets it, once;
 * a Chief that is only found is left as it is. Any other bot the Space still has moves into the
 * Chief, so a Space always ends with one assistant.
 */
export async function ensureFirstBot(deps: FirstBotDeps, actor: Actor): Promise<{ botId: string }> {
  const { botId, created } = await ensureChief(deps.prisma, actor);
  if (created) {
    // Each runs at most once per thread, and in this order: the focus card waits for an intro run
    // that is already committed, so a concurrent call cannot leave both openers.
    await bestEffort(
      "chief intro run",
      deps.getBot(actor, botId).then((bot) => deps.introduce(actor, bot)),
    );
    // A failed card leaves the Chief usable; the person can type to it.
    await bestEffort("chief focus prompt", deps.promptFocus(actor, botId));
  }
  await bestEffort("fold other bots into the chief", deps.consolidate(actor, botId));
  return { botId };
}
