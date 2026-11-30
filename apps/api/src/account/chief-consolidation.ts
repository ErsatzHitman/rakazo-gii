import type { Actor } from "@rakazo/contracts";
import { displayName } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { lockSpaceForContentCreation } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";

export type ConsolidationDeps = {
  prisma: PrismaClient;
  /** The existing soft archive: cancels the bot's runs and pauses what is left. Never deletes. */
  archive: (bot: ArchivedBot, actor: Actor) => Promise<void>;
};

export type ArchivedBot = {
  id: string;
  spaceId: string;
  name: string;
  userId: string;
  archivedAt: Date | null;
  computerId: string | null;
  webhookSecretId: string | null;
};

/**
 * Folds every other live bot of the Space into its Chief of Staff, then archives it. Routines,
 * connected servers, saved logins and secrets move to the Chief, and the old bot's notes are
 * copied under `legacy/<name>/` in the Chief's. Nothing is deleted, and the old chats stay as
 * they were. Safe to repeat and to run at once: the Space lock serializes the moves, and a bot
 * that could not be archived this time is found again next time.
 */
export async function consolidateIntoChief(
  deps: ConsolidationDeps,
  actor: Actor,
  chiefId: string,
): Promise<void> {
  const others = await deps.prisma.bot.findMany({
    where: { spaceId: actor.spaceId, archivedAt: null, id: { not: chiefId } },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  });
  for (const other of others) {
    await bestEffort(
      `fold bot ${other.id} into the Chief`,
      foldAndArchive(deps, actor, chiefId, other),
    );
  }
}

async function foldAndArchive(
  deps: ConsolidationDeps,
  actor: Actor,
  chiefId: string,
  other: ArchivedBot,
): Promise<void> {
  await moveWork(deps.prisma, actor, chiefId, other);
  // Re-read so the archive sees the bot as it is now, and never archives a Chief by mistake.
  const current = await deps.prisma.bot.findFirst({
    where: { id: other.id, spaceId: actor.spaceId, kind: null },
  });
  if (current) await deps.archive(current, actor);
}

async function moveWork(
  prisma: PrismaClient,
  actor: Actor,
  chiefId: string,
  other: ArchivedBot,
): Promise<void> {
  const { spaceId } = actor;
  await prisma.$transaction(async (tx) => {
    await lockSpaceForContentCreation(tx, { spaceId, userId: actor.userId });
    const [chiefThread, otherThread] = await Promise.all([
      tx.thread.findUnique({ where: { botId: chiefId }, select: { id: true } }),
      tx.thread.findUnique({ where: { botId: other.id }, select: { id: true } }),
    ]);
    // Routines keep their schedule and settings. The ones that ran in the old chat run in the Chief's.
    await tx.routine.updateMany({ where: { botId: other.id }, data: { botId: chiefId } });
    if (chiefThread && otherThread) {
      await tx.routine.updateMany({
        where: { botId: chiefId, threadId: otherThread.id },
        data: { threadId: chiefThread.id },
      });
    }

    const chiefServers = await tx.botMcpServer.findMany({
      where: { botId: chiefId },
      select: { serverId: true, userId: true },
    });
    const serverKeys = new Set(chiefServers.map((row) => `${row.serverId}:${row.userId}`));
    const servers = await tx.botMcpServer.findMany({
      where: { botId: other.id },
      select: { id: true, serverId: true, userId: true },
    });
    await tx.botMcpServer.updateMany({
      where: {
        id: {
          in: servers
            .filter((row) => !serverKeys.has(`${row.serverId}:${row.userId}`))
            .map((row) => row.id),
        },
      },
      data: { botId: chiefId },
    });

    const chiefCredentials = await tx.vaultCredentialBot.findMany({
      where: { botId: chiefId },
      select: { credentialId: true },
    });
    const credentialKeys = new Set(chiefCredentials.map((row) => row.credentialId));
    const credentials = await tx.vaultCredentialBot.findMany({
      where: { botId: other.id },
      select: { id: true, credentialId: true },
    });
    await tx.vaultCredentialBot.updateMany({
      where: {
        id: {
          in: credentials
            .filter((row) => !credentialKeys.has(row.credentialId))
            .map((row) => row.id),
        },
      },
      data: { botId: chiefId },
    });

    const chiefSecrets = await tx.botSecret.findMany({
      where: { botId: chiefId },
      select: { userId: true, name: true },
    });
    const secretKeys = new Set(chiefSecrets.map((row) => `${row.userId}:${row.name}`));
    const secrets = await tx.botSecret.findMany({
      where: { botId: other.id },
      select: { id: true, userId: true, name: true },
    });
    await tx.botSecret.updateMany({
      where: {
        id: {
          in: secrets
            .filter((row) => !secretKeys.has(`${row.userId}:${row.name}`))
            .map((row) => row.id),
        },
      },
      data: { botId: chiefId },
    });

    const folder = legacyFolder(other.name);
    const notes = await tx.memoryDocument.findMany({
      where: { spaceId, scope: "bot", botId: other.id },
      select: { userId: true, path: true, content: true },
    });
    const existing = new Set(
      (
        await tx.memoryDocument.findMany({
          where: { spaceId, scope: "bot", botId: chiefId, path: { startsWith: `${folder}/` } },
          select: { path: true },
        })
      ).map((row) => row.path),
    );
    for (const note of notes) {
      const path = `${folder}/${note.path}`;
      if (existing.has(path)) continue;
      await tx.memoryDocument.create({
        data: {
          spaceId,
          userId: note.userId,
          botId: chiefId,
          scope: "bot",
          path,
          content: note.content,
        },
      });
    }
  });
}

/** One folder per old bot, safe as a path segment. */
function legacyFolder(name: string): string {
  const label =
    displayName(name, "bot")
      .replace(/[\\/]+/g, "-")
      .trim() || "bot";
  return `legacy/${label}`;
}
