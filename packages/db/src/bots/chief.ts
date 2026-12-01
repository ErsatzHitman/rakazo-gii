import type { Actor } from "@rakazo/contracts";
import { BOT_COLOR_LIST, FIRST_BOT_SPAWN_KEY } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "../database/client.js";
import { isUniqueViolation } from "../database/prisma-errors.js";
import { lockSpaceForContentCreation } from "../spaces/spaces.js";
import { createRepos } from "./bot-repository.js";

/** `Bot.kind` of a Space's one assistant. */
export const CHIEF_KIND = "chief";
export const CHIEF_NAME = "Chief of Staff";
/** What the Chief was called before it had a kind, so an older Chief is still found. */
const LEGACY_CHIEF_NAME = "Chief";

/** Anything that would add a second assistant to a Space, or take the only one away. */
export class SingleAssistantError extends ClientError {
  constructor() {
    super("FORBIDDEN", "Each Space has one assistant, the Chief of Staff.", "single_assistant");
    this.name = "SingleAssistantError";
  }
}

export type EnsuredChief = {
  botId: string;
  /** True only for the call that made the Chief, so whoever created it can greet it once. */
  created: boolean;
};

const chiefOf = (prisma: Pick<PrismaClient, "bot">, spaceId: string) =>
  prisma.bot.findFirst({
    where: { spaceId, kind: CHIEF_KIND },
    select: { id: true, archivedAt: true },
  });

/** The id of the Space's Chief when it has one, in one indexed read. */
export async function findChiefId(
  prisma: Pick<PrismaClient, "bot">,
  spaceId: string,
): Promise<string | null> {
  const chief = await prisma.bot.findFirst({
    where: { spaceId, kind: CHIEF_KIND, archivedAt: null },
    select: { id: true },
  });
  return chief?.id ?? null;
}

/**
 * The Space's Chief of Staff, made if it is missing. An earlier assistant becomes the Chief: the
 * bot made for first-run, else one named Chief, else the oldest. The Chief keeps the first-run
 * spawn key so the previous release still finds it. Safe to call at once from many requests:
 * the Space lock serializes adoption and the partial unique index allows one Chief.
 */
export async function ensureChief(prisma: PrismaClient, actor: Actor): Promise<EnsuredChief> {
  const existing = await chiefOf(prisma, actor.spaceId);
  if (existing && !existing.archivedAt) return { botId: existing.id, created: false };
  const adopted = await adoptChief(prisma, actor);
  if (adopted) return { botId: adopted, created: false };
  // The seed runs only in the transaction that inserts the bot, so a call that lost a race on
  // the spawn key, and got the winner back, is not the one that made it.
  let madeHere: string | undefined;
  try {
    const bot = await createRepos(prisma).createBot(actor, {
      name: CHIEF_NAME,
      description: "",
      instructions: "",
      notifyOnFinish: true,
      color: BOT_COLOR_LIST.find((color) => color.id === "orange")?.hex,
      spawnKey: FIRST_BOT_SPAWN_KEY,
      kind: CHIEF_KIND,
      fleetManagement: false,
      seed: async (_tx, botId) => {
        madeHere = botId;
      },
    });
    return { botId: bot.id, created: madeHere === bot.id };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const winner = await findChiefId(prisma, actor.spaceId);
    if (!winner) throw error;
    return { botId: winner, created: false };
  }
}

async function adoptChief(prisma: PrismaClient, actor: Actor): Promise<string | null> {
  return prisma.$transaction(async (tx) => {
    await lockSpaceForContentCreation(tx, { spaceId: actor.spaceId, userId: actor.userId });
    // A Chief another call just made, or one an older release archived.
    const chief = await chiefOf(tx, actor.spaceId);
    if (chief) {
      if (chief.archivedAt) {
        await tx.bot.update({ where: { id: chief.id }, data: { archivedAt: null } });
      }
      return chief.id;
    }
    const candidates = await tx.bot.findMany({
      where: { spaceId: actor.spaceId, archivedAt: null },
      select: { id: true, name: true, spawnKey: true },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    });
    const candidate =
      candidates.find((bot) => bot.spawnKey === FIRST_BOT_SPAWN_KEY) ??
      candidates.find((bot) => bot.name === LEGACY_CHIEF_NAME) ??
      candidates.at(0);
    if (!candidate) return null;
    const keyTaken =
      candidate.spawnKey !== null ||
      (await tx.bot.findUnique({
        where: { spaceId_spawnKey: { spaceId: actor.spaceId, spawnKey: FIRST_BOT_SPAWN_KEY } },
        select: { id: true },
      })) !== null;
    await tx.bot.update({
      where: { id: candidate.id },
      data: {
        kind: CHIEF_KIND,
        name: CHIEF_NAME,
        fleetManagement: false,
        ...(keyTaken ? {} : { spawnKey: FIRST_BOT_SPAWN_KEY }),
      },
    });
    return candidate.id;
  });
}
