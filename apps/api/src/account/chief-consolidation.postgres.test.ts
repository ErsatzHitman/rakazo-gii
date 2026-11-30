import { randomBytes } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, bootstrapUserSpace, createDb, ensureChief, runAsTenant } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { consolidateIntoChief } from "./chief-consolidation.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("folding bots into the Chief (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}-${randomBytes(3).toString("hex")}`;
  const users: string[] = [];
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let system: PrismaClient;
  let sequence = 0;

  async function signup() {
    const userId = `fold-${++sequence}-${suffix}`;
    users.push(userId);
    const email = `${userId}@rakazo.test`;
    await system.user.create({ data: { id: userId, name: userId, email, emailVerified: false } });
    const { spaceId } = await bootstrapUserSpace(system, { id: userId });
    const actor: Actor = { userId, spaceId, email, isDeploymentOwner: false };
    const { botId: chiefId } = await runAsTenant({ spaceId, userId }, () =>
      ensureChief(prisma, actor),
    );
    return { actor, chiefId };
  }

  async function otherBot(actor: Actor, name: string) {
    const bot = await system.bot.create({
      data: { spaceId: actor.spaceId, userId: actor.userId, name, color: "blue" },
    });
    const thread = await system.thread.create({
      data: { spaceId: actor.spaceId, botId: bot.id, userId: actor.userId },
    });
    return { bot, thread };
  }

  async function fold(actor: Actor, chiefId: string) {
    const archive = vi.fn(async (bot: { id: string }) => {
      await system.bot.update({ where: { id: bot.id }, data: { archivedAt: new Date() } });
    });
    await runAsTenant({ spaceId: actor.spaceId, userId: actor.userId }, () =>
      consolidateIntoChief({ prisma, archive }, actor, chiefId),
    );
    return archive;
  }

  beforeAll(() => {
    db = createDb(databaseUrl!);
    prisma = db.prisma;
    system = asSystem(prisma);
  });

  afterAll(async () => {
    await system.user.deleteMany({ where: { id: { in: users } } });
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  it("moves routines to the Chief's chat, archives the old bot and deletes nothing", async () => {
    const { actor, chiefId } = await signup();
    const { bot, thread } = await otherBot(actor, "Scout");
    const routine = await system.routine.create({
      data: {
        spaceId: actor.spaceId,
        botId: bot.id,
        userId: actor.userId,
        threadId: thread.id,
        inChat: true,
        active: true,
        name: "Morning",
        prompt: "Summarize the news",
        crons: ["0 9 * * *"],
      },
    });
    const message = await system.message.create({
      data: { threadId: thread.id, role: "user", blocks: [{ kind: "text", text: "hi" }], seq: 1 },
    });
    const chiefThread = await system.thread.findUniqueOrThrow({ where: { botId: chiefId } });

    const archive = await fold(actor, chiefId);

    expect(await system.routine.findUniqueOrThrow({ where: { id: routine.id } })).toMatchObject({
      botId: chiefId,
      threadId: chiefThread.id,
      inChat: true,
      active: true,
    });
    expect(archive).toHaveBeenCalledTimes(1);
    expect(archive.mock.calls[0]?.[0]).toMatchObject({ id: bot.id });
    expect(
      (await system.bot.findUniqueOrThrow({ where: { id: bot.id } })).archivedAt,
    ).not.toBeNull();
    // The old chat is left exactly as it was.
    expect(await system.thread.findUnique({ where: { botId: bot.id } })).not.toBeNull();
    expect(await system.message.findUnique({ where: { id: message.id } })).not.toBeNull();
    expect((await system.bot.findUniqueOrThrow({ where: { id: chiefId } })).archivedAt).toBeNull();
  });

  it("moves servers and saved logins, and skips the ones the Chief already has", async () => {
    const { actor, chiefId } = await signup();
    const { bot } = await otherBot(actor, "Scout");
    const [shared, extra] = await Promise.all(
      ["shared", "extra"].map((slug) =>
        system.mcpServer.create({
          data: {
            spaceId: actor.spaceId,
            userId: actor.userId,
            slug,
            name: slug,
            transport: "http",
            endpoint: `https://${slug}.example.test`,
          },
        }),
      ),
    );
    const assign = (botId: string, serverId: string) =>
      system.botMcpServer.create({
        data: { spaceId: actor.spaceId, userId: actor.userId, botId, serverId },
      });
    await assign(chiefId, shared!.id);
    await assign(bot.id, shared!.id);
    await assign(bot.id, extra!.id);
    const login = await system.vaultCredential.create({
      data: {
        id: `cred-${suffix}-${sequence}`,
        userId: actor.userId,
        spaceId: actor.spaceId,
        name: "site",
        origin: "https://site.example.test",
        auth: { type: "login" },
        ciphertext: "sealed",
      },
    });
    await system.vaultCredentialBot.createMany({
      data: [chiefId, bot.id].map((botId) => ({
        credentialId: login.id,
        botId,
        userId: actor.userId,
        spaceId: actor.spaceId,
      })),
    });

    await fold(actor, chiefId);

    const onChief = await system.botMcpServer.findMany({ where: { botId: chiefId } });
    expect(onChief.map((row) => row.serverId).sort()).toEqual([shared!.id, extra!.id].sort());
    // The duplicate stays with the archived bot; nothing was deleted.
    expect(await system.botMcpServer.count({ where: { botId: bot.id } })).toBe(1);
    expect(await system.vaultCredentialBot.count({ where: { botId: chiefId } })).toBe(1);
    expect(await system.vaultCredentialBot.count({ where: { botId: bot.id } })).toBe(1);
  });

  it("copies the old bot's notes once, under its own folder", async () => {
    const { actor, chiefId } = await signup();
    const { bot } = await otherBot(actor, "Scout");
    await runAsTenant({ spaceId: actor.spaceId, userId: actor.userId }, () =>
      prisma.memoryDocument.create({
        data: {
          spaceId: actor.spaceId,
          userId: actor.userId,
          botId: bot.id,
          scope: "bot",
          path: "MEMORY.md",
          content: "Prefers short answers.",
        },
      }),
    );

    await fold(actor, chiefId);
    // A second pass finds nothing left to fold and copies nothing again.
    await fold(actor, chiefId);

    const copies = await runAsTenant({ spaceId: actor.spaceId, userId: actor.userId }, () =>
      prisma.memoryDocument.findMany({
        where: { spaceId: actor.spaceId, botId: chiefId, path: "legacy/Scout/MEMORY.md" },
      }),
    );
    expect(copies).toHaveLength(1);
    expect(copies[0]?.content).toBe("Prefers short answers.");
    const original = await runAsTenant({ spaceId: actor.spaceId, userId: actor.userId }, () =>
      prisma.memoryDocument.count({ where: { botId: bot.id, path: "MEMORY.md" } }),
    );
    expect(original).toBe(1);
  });

  it("moves connected channels, saved skills and the webhook secret to the Chief", async () => {
    const { actor, chiefId } = await signup();
    const { bot } = await otherBot(actor, "Scout");
    const { spaceId, userId } = actor;
    const tag = `${suffix}-${sequence}`;
    await system.bot.update({ where: { id: bot.id }, data: { webhookSecretId: `hook-${tag}` } });
    const installation = await system.messagingInstallation.create({
      data: {
        provider: "slack",
        workspaceId: `team-${tag}`,
        workspaceName: "Team",
        spaceId,
        userId,
        botId: bot.id,
        ciphertext: "sealed",
      },
    });
    const identity = await system.messagingIdentity.create({
      data: { provider: "slack", address: `U-${tag}`, userId, spaceId, botId: bot.id },
    });
    const conversation = await system.externalConversation.create({
      data: {
        provider: "slack",
        workspaceId: installation.workspaceId,
        externalKey: "C1",
        conversationId: "C1",
        spaceId,
        userId,
        botId: bot.id,
      },
    });
    await system.botEmailAddress.create({ data: { name: `scout-${tag}`, botId: bot.id } });
    const skill = (status: string) =>
      system.taughtSkill.create({
        data: { spaceId, userId, botId: bot.id, status, goal: status, name: status },
      });
    const [saved, recording] = await Promise.all([skill("saved"), skill("recording")]);

    await fold(actor, chiefId);

    const owner = async (rows: Promise<{ botId: string | null } | null>) => (await rows)?.botId;
    expect(
      await owner(system.messagingInstallation.findUnique({ where: { id: installation.id } })),
    ).toBe(chiefId);
    expect(await owner(system.messagingIdentity.findUnique({ where: { id: identity.id } }))).toBe(
      chiefId,
    );
    expect(
      await owner(system.externalConversation.findUnique({ where: { id: conversation.id } })),
    ).toBe(chiefId);
    expect(
      await owner(system.botEmailAddress.findUnique({ where: { name: `scout-${tag}` } })),
    ).toBe(chiefId);
    expect(await owner(system.taughtSkill.findUnique({ where: { id: saved.id } }))).toBe(chiefId);
    // A recording in progress stays: a bot has at most one.
    expect(await owner(system.taughtSkill.findUnique({ where: { id: recording.id } }))).toBe(
      bot.id,
    );
    expect((await system.bot.findUniqueOrThrow({ where: { id: chiefId } })).webhookSecretId).toBe(
      `hook-${tag}`,
    );
    expect(
      (await system.bot.findUniqueOrThrow({ where: { id: bot.id } })).webhookSecretId,
    ).toBeNull();
  });

  it("leaves a single-slot connection with the old bot when the Chief has its own", async () => {
    const { actor, chiefId } = await signup();
    const { bot } = await otherBot(actor, "Scout");
    const tag = `${suffix}-${sequence}`;
    await Promise.all(
      [chiefId, bot.id].map((botId, index) =>
        system.messagingIdentity.create({
          data: {
            provider: "slack",
            address: `U${index}-${tag}`,
            userId: actor.userId,
            spaceId: actor.spaceId,
            botId,
          },
        }),
      ),
    );

    await fold(actor, chiefId);

    expect(await system.messagingIdentity.count({ where: { botId: chiefId } })).toBe(1);
    expect(await system.messagingIdentity.count({ where: { botId: bot.id } })).toBe(1);
    expect(
      (await system.bot.findUniqueOrThrow({ where: { id: bot.id } })).archivedAt,
    ).not.toBeNull();
  });

  it("does nothing when the Chief is alone", async () => {
    const { actor, chiefId } = await signup();
    const archive = await fold(actor, chiefId);
    expect(archive).not.toHaveBeenCalled();
  });
});
