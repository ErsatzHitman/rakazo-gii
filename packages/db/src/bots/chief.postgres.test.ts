import { randomBytes } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { FIRST_BOT_SPAWN_KEY } from "@rakazo/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bootstrapUserSpace } from "../account/bootstrap-user.js";
import type { PrismaClient } from "../database/client.js";
import { createDb } from "../database/client.js";
import { asSystem, runAsSystem, runAsTenant } from "../database/row-security.js";
import { createRepos } from "./bot-repository.js";
import { CHIEF_KIND, CHIEF_NAME, ensureChief } from "./chief.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("ensureChief (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}-${randomBytes(3).toString("hex")}`;
  const users: string[] = [];
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let system: PrismaClient;
  let sequence = 0;

  async function signup(): Promise<Actor> {
    const userId = `chief-${++sequence}-${suffix}`;
    users.push(userId);
    const email = `${userId}@rakazo.test`;
    await system.user.create({ data: { id: userId, name: userId, email, emailVerified: false } });
    const { spaceId } = await bootstrapUserSpace(system, { id: userId });
    return { userId, spaceId, email, isDeploymentOwner: false };
  }

  async function bot(
    actor: Actor,
    data: { name: string; position?: number; spawnKey?: string; archivedAt?: Date },
  ) {
    const created = await system.bot.create({
      data: { spaceId: actor.spaceId, userId: actor.userId, color: "blue", ...data },
    });
    await system.thread.create({
      data: { spaceId: actor.spaceId, botId: created.id, userId: actor.userId },
    });
    return created;
  }

  const ensure = (actor: Actor) =>
    runAsTenant({ spaceId: actor.spaceId, userId: actor.userId }, () => ensureChief(prisma, actor));
  const chiefs = (actor: Actor) =>
    system.bot.findMany({ where: { spaceId: actor.spaceId, kind: CHIEF_KIND } });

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

  it("makes the Chief of Staff once, with its thread and the first-run key", async () => {
    const actor = await signup();
    const first = await ensure(actor);
    const second = await ensure(actor);
    expect(first.created).toBe(true);
    expect(second).toEqual({ botId: first.botId, created: false });
    const [chief] = await chiefs(actor);
    expect(chief).toMatchObject({
      id: first.botId,
      name: CHIEF_NAME,
      spawnKey: FIRST_BOT_SPAWN_KEY,
      fleetManagement: false,
    });
    expect(await system.thread.count({ where: { botId: first.botId } })).toBe(1);
  });

  it("adopts the bot made for first-run before any other", async () => {
    const actor = await signup();
    const oldest = await bot(actor, { name: "Scout", position: 0 });
    const keyed = await bot(actor, { name: "Helper", position: 1, spawnKey: FIRST_BOT_SPAWN_KEY });
    await expect(ensure(actor)).resolves.toEqual({ botId: keyed.id, created: false });
    expect(await system.bot.findUnique({ where: { id: keyed.id } })).toMatchObject({
      kind: CHIEF_KIND,
      name: CHIEF_NAME,
      fleetManagement: false,
    });
    expect((await system.bot.findUnique({ where: { id: oldest.id } }))?.kind).toBeNull();
  });

  it("adopts a bot named Chief before the oldest, and keeps the first-run key findable", async () => {
    const actor = await signup();
    await bot(actor, { name: "Scout", position: 0 });
    const named = await bot(actor, { name: "Chief", position: 1 });
    await expect(ensure(actor)).resolves.toEqual({ botId: named.id, created: false });
    expect(await system.bot.findUnique({ where: { id: named.id } })).toMatchObject({
      kind: CHIEF_KIND,
      spawnKey: FIRST_BOT_SPAWN_KEY,
    });
  });

  it("adopts the oldest live bot by position, skipping archived ones", async () => {
    const actor = await signup();
    await bot(actor, { name: "Gone", position: 0, archivedAt: new Date() });
    const second = await bot(actor, { name: "Second", position: 2 });
    const first = await bot(actor, { name: "First", position: 1 });
    await expect(ensure(actor)).resolves.toEqual({ botId: first.id, created: false });
    expect((await system.bot.findUnique({ where: { id: second.id } }))?.kind).toBeNull();
  });

  it("brings back a Chief an older release archived", async () => {
    const actor = await signup();
    const { botId } = await ensure(actor);
    await system.bot.update({ where: { id: botId }, data: { archivedAt: new Date() } });
    await expect(ensure(actor)).resolves.toEqual({ botId, created: false });
    expect((await system.bot.findUnique({ where: { id: botId } }))?.archivedAt).toBeNull();
  });

  it("leaves exactly one Chief when many first loads arrive at once", async () => {
    const actor = await signup();
    const results = await Promise.all(Array.from({ length: 6 }, () => ensure(actor)));
    expect(new Set(results.map((result) => result.botId)).size).toBe(1);
    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect(await chiefs(actor)).toHaveLength(1);
  });

  it("leaves exactly one Chief when adoption races with creation", async () => {
    const actor = await signup();
    await bot(actor, { name: "Scout", position: 0 });
    const results = await Promise.all(Array.from({ length: 4 }, () => ensure(actor)));
    expect(new Set(results.map((result) => result.botId)).size).toBe(1);
    expect(await chiefs(actor)).toHaveLength(1);
    expect(await system.bot.count({ where: { spaceId: actor.spaceId } })).toBe(1);
  });

  it("lists only the Chief when asked to, in a Space and in the navigation of its Spaces", async () => {
    const actor = await signup();
    const { botId } = await ensure(actor);
    await bot(actor, { name: "Scout", position: 5 });
    const repos = createRepos(prisma);
    const listed = await runAsTenant({ spaceId: actor.spaceId, userId: actor.userId }, () =>
      repos.listBots(actor, { chiefOnly: true }),
    );
    expect(listed.map((row) => row.id)).toEqual([botId]);
    const navigation = await runAsSystem("test the navigation read", () =>
      repos.listSpaceBotsForSpaces([actor.spaceId], actor.userId, { chiefOnly: true }),
    );
    expect(navigation.map((row) => row.id)).toEqual([botId]);
  });
});
