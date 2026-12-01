import { randomBytes } from "node:crypto";
import { createRouterClient } from "@orpc/server";
import type { ArtifactStore, JobPublisher, SandboxProvider } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, bootstrapUserSpace, createDb } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("one assistant per Space (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}-${randomBytes(3).toString("hex")}`;
  const users: string[] = [];
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let system: PrismaClient;
  let sequence = 0;

  const deps = () =>
    ({
      prisma,
      // The scripted runtime queues no intro run, so greeting a new Chief touches no model.
      env: { agentRuntime: "scripted" },
      sandbox: { releaseScreen: async () => undefined } as unknown as SandboxProvider,
      home: {},
      jobs: { cancel: vi.fn(async () => undefined), enqueue: vi.fn() } as unknown as JobPublisher,
      artifacts: { remove: vi.fn() } as unknown as ArtifactStore,
      dataDir: "unused",
    }) as unknown as RouterDeps;
  const client = (actor: Actor) => createRouterClient(createRouter(deps()), { context: { actor } });

  async function signup(): Promise<Actor> {
    const userId = `single-${++sequence}-${suffix}`;
    users.push(userId);
    const email = `${userId}@rakazo.test`;
    await system.user.create({ data: { id: userId, name: userId, email, emailVerified: false } });
    const { spaceId } = await bootstrapUserSpace(system, { id: userId });
    return { userId, spaceId, email, isDeploymentOwner: false };
  }

  async function legacyBot(actor: Actor, name: string, position: number) {
    const bot = await system.bot.create({
      data: { spaceId: actor.spaceId, userId: actor.userId, name, color: "blue", position },
    });
    const thread = await system.thread.create({
      data: { spaceId: actor.spaceId, botId: bot.id, userId: actor.userId },
    });
    return { bot, thread };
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

  it("lists only the Chief in the current Space, with no groups or sections", async () => {
    const actor = await signup();
    const navigation = await client(actor).spaces.list();
    expect(navigation.firstBotDue).toBe(false);
    expect(navigation.current.bots.map((bot) => bot.name)).toEqual(["Chief of Staff"]);
    expect(navigation.current.groups).toEqual([]);
    expect(navigation.current.botSections).toEqual([]);
    const entry = navigation.spaces.find((space) => space.id === actor.spaceId);
    expect(entry?.bots.map((bot) => bot.id)).toEqual([navigation.current.bots[0]?.id]);
    expect((await client(actor).onboarding.firstBot()).botId).toBe(navigation.current.bots[0]?.id);
    expect((await client(actor).bots.list()).map((bot) => bot.id)).toEqual([
      navigation.current.bots[0]?.id,
    ]);
  });

  it("keeps instruction history out of the roster and returns it on the single-bot read", async () => {
    const actor = await signup();
    const chief = (await client(actor).spaces.list()).current.bots[0]!;
    expect(Object.hasOwn(chief, "instructionHistory")).toBe(false);
    expect(
      Array.isArray((await client(actor).bots.get({ botId: chief.id })).instructionHistory),
    ).toBe(true);
  });

  it("makes another Space's Chief only when that Space is opened", async () => {
    const actor = await signup();
    const created = await client(actor).spaces.create({ name: "Side project" });
    const other = { ...actor, spaceId: created.id };
    const before = await client(actor).spaces.list();
    expect(before.spaces.find((space) => space.id === created.id)?.bots).toEqual([]);
    await client(other).spaces.list();
    const after = await client(actor).spaces.list();
    expect(after.spaces.find((space) => space.id === created.id)?.bots).toHaveLength(1);
  });

  it("turns the first bot into the Chief and folds the rest into it", async () => {
    const actor = await signup();
    const first = await legacyBot(actor, "Scout", 0);
    const second = await legacyBot(actor, "Writer", 1);
    const routine = await system.routine.create({
      data: {
        spaceId: actor.spaceId,
        botId: second.bot.id,
        userId: actor.userId,
        threadId: second.thread.id,
        inChat: true,
        active: true,
        name: "Digest",
        prompt: "Summarize",
        crons: ["0 9 * * *"],
      },
    });

    const navigation = await client(actor).spaces.list();

    expect(navigation.current.bots.map((bot) => bot.id)).toEqual([first.bot.id]);
    expect(await system.bot.findUniqueOrThrow({ where: { id: first.bot.id } })).toMatchObject({
      kind: "chief",
      name: "Chief of Staff",
    });
    expect(await system.bot.findUniqueOrThrow({ where: { id: second.bot.id } })).toMatchObject({
      kind: null,
    });
    expect(
      (await system.bot.findUniqueOrThrow({ where: { id: second.bot.id } })).archivedAt,
    ).not.toBeNull();
    expect(await system.routine.findUniqueOrThrow({ where: { id: routine.id } })).toMatchObject({
      botId: first.bot.id,
      threadId: first.thread.id,
      active: true,
    });
    expect(await system.thread.findUnique({ where: { botId: second.bot.id } })).not.toBeNull();
  });

  it("refuses to add another assistant in any way", async () => {
    const actor = await signup();
    const api = client(actor);
    const chiefId = (await api.spaces.list()).current.bots[0]!.id;
    const refused = { code: "single_assistant" };
    await expect(api.bots.create({ name: "Scout" })).rejects.toMatchObject(refused);
    await expect(api.bots.duplicate({ botId: chiefId })).rejects.toMatchObject(refused);
    await expect(api.bots.restore({ botId: chiefId })).rejects.toMatchObject(refused);
    await expect(
      api.bots.importCreate({
        files: [{ path: "AGENTS.md", content: "Be brief." }],
        name: "Scout",
        selection: { instructions: [], memory: [], skills: [] },
      }),
    ).rejects.toMatchObject(refused);
    await expect(
      api.bots.importMany({
        agents: [
          { importKey: "import-key-1", files: [{ path: "AGENTS.md", content: "Be brief." }] },
        ],
      }),
    ).rejects.toMatchObject(refused);
    await expect(
      api.bots.createFromTemplate({ templateId: "morning-briefing", version: 1 }),
    ).rejects.toMatchObject(refused);
    await expect(
      api.groups.create({ name: "Standup", botIds: [chiefId, "bot-b"] }),
    ).rejects.toMatchObject(refused);
    await expect(api.groups.duplicate({ groupId: "group-1" })).rejects.toMatchObject(refused);
    await expect(api.groups.restore({ groupId: "group-1" })).rejects.toMatchObject(refused);
    await expect(api.botSections.create({ botId: chiefId, name: "Work" })).rejects.toMatchObject(
      refused,
    );
    expect(await system.bot.count({ where: { spaceId: actor.spaceId } })).toBe(1);
  });

  it("refuses to archive or remove the Chief", async () => {
    const actor = await signup();
    const api = client(actor);
    const chiefId = (await api.spaces.list()).current.bots[0]!.id;
    await expect(api.bots.archive({ botId: chiefId })).rejects.toMatchObject({
      code: "single_assistant",
    });
    await expect(api.bots.remove({ botId: chiefId, deleteMemories: false })).rejects.toMatchObject({
      code: "single_assistant",
    });
    expect((await system.bot.findUniqueOrThrow({ where: { id: chiefId } })).archivedAt).toBeNull();
  });

  it("keeps the whole chat when a client asks to clear it", async () => {
    const actor = await signup();
    const api = client(actor);
    const chiefId = (await api.spaces.list()).current.bots[0]!.id;
    const thread = await system.thread.findUniqueOrThrow({ where: { botId: chiefId } });
    const message = await system.message.create({
      data: { threadId: thread.id, role: "user", blocks: [{ kind: "text", text: "hi" }], seq: 1 },
    });
    await expect(api.threads.clear({ botId: chiefId })).rejects.toMatchObject({
      code: "history_is_permanent",
    });
    expect(await system.message.findUnique({ where: { id: message.id } })).not.toBeNull();
  });
});
