import { randomBytes } from "node:crypto";
import { createRouterClient } from "@orpc/server";
import type { ArtifactStore, JobPublisher, SandboxProvider } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, bootstrapUserSpace, createDb, createThreadEvents } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("specialist profiles API (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}-${randomBytes(3).toString("hex")}`;
  const users: string[] = [];
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let system: PrismaClient;
  let sequence = 0;
  const publishSpaceChange = vi.fn(async () => undefined);

  const deps = () =>
    ({
      prisma,
      events: { ...createThreadEvents(prisma), publishSpaceChange },
      env: { agentRuntime: "scripted" },
      sandbox: { releaseScreen: async () => undefined } as unknown as SandboxProvider,
      home: {},
      jobs: { cancel: vi.fn(async () => undefined), enqueue: vi.fn() } as unknown as JobPublisher,
      artifacts: { remove: vi.fn() } as unknown as ArtifactStore,
      dataDir: "unused",
    }) as unknown as RouterDeps;
  const client = (actor: Actor) => createRouterClient(createRouter(deps()), { context: { actor } });

  async function signup(): Promise<Actor> {
    const userId = `spp${++sequence}-${suffix}`;
    users.push(userId);
    const email = `${userId}@rakazo.test`;
    await system.user.create({ data: { id: userId, name: userId, email, emailVerified: false } });
    const { spaceId } = await bootstrapUserSpace(system, { id: userId });
    return { userId, spaceId, email, isDeploymentOwner: false };
  }

  const profile = (actor: Actor, name: string, data: object = {}) =>
    system.specialistProfile.create({
      data: {
        spaceId: actor.spaceId,
        userId: actor.userId,
        name,
        description: `${name} description`,
        instructions: `${name} instructions`,
        ...data,
      },
    });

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

  it("lists active profiles before retired ones and says who may edit", async () => {
    const owner = await signup();
    const retired = await profile(owner, "Retired one", { retiredAt: new Date() });
    await profile(owner, "Idle");
    await profile(owner, "Busy", { lastUsedAt: new Date() });

    const rows = await client(owner).specialistProfiles.list();

    expect(rows.map((row) => row.name)).toEqual(["Busy", "Idle", "Retired one"]);
    expect(rows.find((row) => row.id === retired.id)?.retiredAt).toEqual(expect.any(String));
    expect(rows.every((row) => row.canEdit)).toBe(true);
  });

  it("edits, retires and restores a profile, signalling once per write", async () => {
    const owner = await signup();
    const made = await profile(owner, "Analyst");
    const rpc = client(owner).specialistProfiles;
    publishSpaceChange.mockClear();

    const updated = await rpc.update({ id: made.id, instructions: "Be brief.", tools: ["web"] });
    expect(updated).toMatchObject({ version: 2, instructions: "Be brief.", tools: ["web"] });
    expect((await rpc.retire({ id: made.id })).retiredAt).toEqual(expect.any(String));
    expect((await rpc.restore({ id: made.id })).retiredAt).toBeNull();
    expect(publishSpaceChange.mock.calls).toEqual(
      Array.from({ length: 3 }, () => [owner.spaceId, "specialists"]),
    );

    const duplicate = await profile(owner, "Other");
    await expect(rpc.update({ id: duplicate.id, name: "analyst" })).rejects.toMatchObject({
      code: "specialist_profile_name_taken",
    });
  });

  it("lets another member read a profile but not change it", async () => {
    const owner = await signup();
    const made = await profile(owner, "Analyst");
    const member = await signup();
    const asMember = client({ ...member, spaceId: owner.spaceId }).specialistProfiles;

    expect(await asMember.get({ id: made.id })).toMatchObject({ name: "Analyst", canEdit: false });
    await expect(asMember.update({ id: made.id, name: "Mine" })).rejects.toMatchObject({
      code: "specialist_profile_not_creator",
    });
    await expect(asMember.retire({ id: made.id })).rejects.toMatchObject({
      code: "specialist_profile_not_creator",
    });
  });
});
