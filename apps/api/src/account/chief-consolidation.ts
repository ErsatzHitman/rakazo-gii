import type { Actor } from "@rakazo/contracts";
import { displayName } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { lockSpaceForContentCreation } from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";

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
 * connected servers, saved logins, secrets, saved skills, the to-do list and every connected
 * channel (messaging installations and identity, connected chats, the email address, the webhook
 * secret, meeting calendar rules and sessions, the browser profile) move to the Chief so they
 * keep working, and the old bot's notes are copied under `legacy/<name>/` in the Chief's. A
 * single-slot connection the Chief already has stays with the old bot and is logged. Nothing is
 * deleted, and the old chats stay as they were. Safe to repeat and to run at once: the Space lock
 * serializes the moves, and a bot that could not be archived this time is found again next time.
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

type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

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

    await moveIntegrations(tx, { spaceId, chiefId, otherId: other.id });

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

/**
 * Re-points what the old bot was connected to at the Chief. Rows with a key that includes the bot
 * move whole; connections with one slot per bot move only when the Chief's slot is empty.
 */
async function moveIntegrations(
  tx: Tx,
  { spaceId, chiefId, otherId }: { spaceId: string; chiefId: string; otherId: string },
): Promise<void> {
  const from = { botId: otherId };
  const to = { botId: chiefId };
  await tx.messagingInstallation.updateMany({ where: { ...from, spaceId }, data: to });
  await tx.messagingInstallSession.updateMany({ where: { ...from, spaceId }, data: to });
  await tx.externalConversation.updateMany({ where: { ...from, spaceId }, data: to });
  await tx.meetingSession.updateMany({ where: { ...from, spaceId }, data: to });
  await tx.meetingCalendarRule.updateMany({
    where: { ...from, connection: { spaceId } },
    data: to,
  });
  await tx.meetingCalendarAuthorization.updateMany({ where: { ...from, spaceId }, data: to });
  await tx.scratchpadItem.updateMany({ where: { ...from, spaceId }, data: to });
  // A recording in progress stays: a bot has at most one.
  await tx.taughtSkill.updateMany({ where: { ...from, spaceId, status: "saved" }, data: to });

  const granted = await tx.organizationLoginGrant.findMany({
    where: to,
    select: { loginId: true },
  });
  await tx.organizationLoginGrant.updateMany({
    where: { ...from, loginId: { notIn: granted.map((row) => row.loginId) } },
    data: to,
  });

  const left: string[] = [];
  const slot = async (
    label: string,
    has: (botId: string) => Promise<boolean>,
    move: () => Promise<unknown>,
  ) => {
    if (!(await has(otherId))) return;
    if (await has(chiefId)) left.push(label);
    else await move();
  };
  await slot(
    "messaging identity",
    async (botId) => Boolean(await tx.messagingIdentity.findUnique({ where: { botId } })),
    () => tx.messagingIdentity.updateMany({ where: from, data: to }),
  );
  await slot(
    "email address",
    async (botId) => Boolean(await tx.botEmailAddress.findUnique({ where: { botId } })),
    () => tx.botEmailAddress.updateMany({ where: from, data: to }),
  );
  await slot(
    "browser profile",
    async (botId) => Boolean(await tx.browserProfile.findUnique({ where: { botId } })),
    () => tx.browserProfile.updateMany({ where: from, data: to }),
  );
  await slot(
    "webhook secret",
    async (botId) =>
      Boolean(
        (await tx.bot.findUnique({ where: { id: botId }, select: { webhookSecretId: true } }))
          ?.webhookSecretId,
      ),
    async () => {
      const old = await tx.bot.findUniqueOrThrow({
        where: { id: otherId },
        select: { webhookSecretId: true },
      });
      await tx.bot.update({ where: { id: otherId }, data: { webhookSecretId: null } });
      await tx.bot.update({
        where: { id: chiefId },
        data: { webhookSecretId: old.webhookSecretId },
      });
    },
  );
  if (left.length)
    getLogger().warn("chief.consolidation.connection_kept", {
      "bot.id": otherId,
      "chief.id": chiefId,
      connections: left.join(", "),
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
