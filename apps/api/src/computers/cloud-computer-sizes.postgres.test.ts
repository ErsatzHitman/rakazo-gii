import { createRouterClient } from "@orpc/server";
import type { Actor } from "@rakazo/contracts";
import { asSystem, computerStartSize, createDb, createThreadEvents } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";

const databaseUrl = process.env.VERIFY_DATABASE && process.env.DATABASE_URL;

describe.skipIf(!databaseUrl)("cloud computer sizing (PostgreSQL)", () => {
  const key = `computer-size-rpc-${process.pid}-${Date.now()}`;
  const organizationId = `${key}-org`;
  const spaceId = `${key}-space`;
  const ownerId = `${key}-owner`;
  const memberId = `${key}-member`;
  const sizedComputerId = `${key}-sized`;
  const fixedComputerId = `${key}-fixed`;
  let db: ReturnType<typeof createDb>;
  let prisma: ReturnType<typeof createDb>["prisma"];

  beforeAll(async () => {
    db = createDb(databaseUrl!);
    prisma = asSystem(db.prisma);
    const createdAt = new Date();
    await prisma.organization.create({
      data: { id: organizationId, name: "Work", slug: key, createdAt },
    });
    await prisma.space.create({
      data: { id: spaceId, organizationId, name: "Main", isDefault: true },
    });
    for (const [userId, role] of [
      [ownerId, "owner"],
      [memberId, "member"],
    ] as const) {
      await prisma.user.create({
        data: { id: userId, email: `${userId}@example.test`, name: role, emailVerified: true },
      });
      await prisma.member.create({
        data: { id: `${userId}-membership`, organizationId, userId, role, createdAt },
      });
    }
    await prisma.computer.createMany({
      data: [
        { id: sizedComputerId, kind: "boat" },
        { id: fixedComputerId, kind: "docker" },
      ].map(({ id, kind }) => ({
        id,
        kind,
        spaceId,
        userId: ownerId,
        scope: "team",
        scopeKey: id,
        homeKey: id,
      })),
    });
  });

  afterAll(async () => {
    if (!db) return;
    await prisma.organization.deleteMany({ where: { id: organizationId } });
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, memberId] } } });
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  function client(userId: string) {
    const actor: Actor = {
      userId,
      spaceId,
      email: `${userId}@example.test`,
      isDeploymentOwner: false,
    };
    const router = createRouter({
      prisma: db.prisma,
      events: createThreadEvents(db.prisma),
      env: {
        defaultProvider: "fake",
        defaultModel: "fake-model",
        webOrigin: "https://example.test",
        sandboxProvider: "docker",
      },
    } as RouterDeps);
    return createRouterClient(router, { context: { actor } });
  }

  it("lists and saves provider-supported sizes without a subscription", async () => {
    const owner = client(ownerId);
    await expect(owner.cloudComputers.list()).resolves.toMatchObject({
      computers: [{ id: sizedComputerId, size: "standard" }],
      available: ["standard", "large", "xlarge"],
      canManage: true,
    });
    await expect(
      owner.cloudComputers.setSize({ computerId: sizedComputerId, size: "xlarge" }),
    ).resolves.toEqual({ ok: true });
    await expect(computerStartSize(prisma, sizedComputerId)).resolves.toBe("xlarge");
  });

  it("refuses sizing on a provider with a fixed machine size", async () => {
    await expect(
      client(ownerId).cloudComputers.setSize({ computerId: fixedComputerId, size: "xlarge" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(computerStartSize(prisma, fixedComputerId)).resolves.toBe("standard");
  });

  it("lets a member view sizes and refuses their write", async () => {
    const member = client(memberId);
    await expect(member.cloudComputers.list()).resolves.toMatchObject({ canManage: false });
    await expect(
      member.cloudComputers.setSize({ computerId: sizedComputerId, size: "large" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
