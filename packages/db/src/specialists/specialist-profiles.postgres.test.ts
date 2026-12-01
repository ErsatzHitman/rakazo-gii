import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { createDb } from "../database/client.js";
import { runAsSystem, runAsTenant } from "../database/row-security.js";
import {
  createSpecialistProfile,
  findSpecialistProfileByName,
  getSpecialistProfile,
  listSpecialistProfiles,
  readSpecialistProfile,
  recordSpecialistProfileUse,
  restoreSpecialistProfile,
  retireSpecialistProfile,
  updateSpecialistProfile,
} from "./specialist-profiles.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("specialist profiles (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const organizationId = `sp-org-${suffix}`;
  const tenants = ["a", "b"].map((name) => ({
    userId: `sp-user-${name}-${suffix}`,
    spaceId: `sp-space-${name}-${suffix}`,
  }));
  const [a, b] = tenants as [(typeof tenants)[0], (typeof tenants)[0]];
  const colleague = { spaceId: a.spaceId, userId: `sp-user-colleague-${suffix}` };
  let handle: ReturnType<typeof createDb>;
  let db: PrismaClient;

  const asA = <T>(fn: () => Promise<T>) =>
    runAsTenant({ spaceId: a.spaceId, userId: a.userId }, fn);
  const asB = <T>(fn: () => Promise<T>) =>
    runAsTenant({ spaceId: b.spaceId, userId: b.userId }, fn);
  const input = (name: string) => ({
    name,
    description: `${name} description`,
    instructions: `${name} instructions`,
  });

  beforeAll(() =>
    runAsSystem("test fixture", async () => {
      handle = createDb(databaseUrl!, { encryptContent: true });
      db = handle.prisma;
      await db.organization.create({
        data: {
          id: organizationId,
          name: "Specialists",
          slug: organizationId,
          createdAt: new Date(),
        },
      });
      for (const t of tenants) {
        await db.user.create({
          data: {
            id: t.userId,
            name: t.userId,
            email: `${t.userId}@rakazo.test`,
            emailVerified: true,
          },
        });
        await db.space.create({ data: { id: t.spaceId, organizationId, name: t.userId } });
      }
    }),
  );

  afterAll(async () => {
    if (!handle) return;
    await runAsSystem("test cleanup", async () => {
      await db.organization.deleteMany({ where: { id: organizationId } });
      await db.user.deleteMany({ where: { id: { in: tenants.map((t) => t.userId) } } });
    });
    await db.$disconnect();
    await handle.pool.end();
  });

  it("keeps active names unique per Space ignoring case, and frees a retired name", () =>
    asA(async () => {
      const first = await createSpecialistProfile(db, a, input("Research  Analyst"));
      expect(first.name).toBe("Research Analyst");
      await expect(createSpecialistProfile(db, a, input("research analyst"))).rejects.toMatchObject(
        {
          code: "specialist_profile_name_taken",
          kind: "CONFLICT",
        },
      );
      await asB(() => createSpecialistProfile(db, b, input("research analyst")));

      await retireSpecialistProfile(db, a, first.id);
      const second = await createSpecialistProfile(db, a, input("research analyst"));
      expect(await findSpecialistProfileByName(db, a.spaceId, " RESEARCH analyst ")).toMatchObject({
        id: second.id,
      });
      await expect(restoreSpecialistProfile(db, a, first.id)).rejects.toMatchObject({
        code: "specialist_profile_name_taken",
      });
    }));

  it("matches a name literally, so underscores and percent signs are not wildcards", () =>
    asA(async () => {
      await createSpecialistProfile(db, a, input("Wild_card"));
      expect(await findSpecialistProfileByName(db, a.spaceId, "Wild_card")).not.toBeNull();
      expect(await findSpecialistProfileByName(db, a.spaceId, "WildXcard")).toBeNull();
      expect(await findSpecialistProfileByName(db, a.spaceId, "Wild%")).toBeNull();
    }));

  it("bumps the version on a change, and leaves an identical patch alone", () =>
    asA(async () => {
      const made = await createSpecialistProfile(db, a, {
        ...input("Version check"),
        skills: ["research"],
        toolScope: ["web"],
      });
      expect(made.version).toBe(1);
      const same = await updateSpecialistProfile(db, a, made.id, {
        description: made.description,
        skills: ["research"],
        toolScope: ["web"],
      });
      expect(same.version).toBe(1);
      const changed = await updateSpecialistProfile(db, a, made.id, {
        instructions: "Be brief.",
        toolScope: null,
        modelProvider: "p",
        modelId: "m",
      });
      expect(changed).toMatchObject({
        version: 2,
        instructions: "Be brief.",
        toolScope: null,
        modelProvider: "p",
        modelId: "m",
      });
    }));

  it("lets only the creator change it and refuses a stale write", () =>
    asA(async () => {
      const made = await createSpecialistProfile(db, a, input("Creator only"));
      await expect(
        updateSpecialistProfile(db, colleague, made.id, { description: "x" }),
      ).rejects.toMatchObject({ code: "specialist_profile_not_creator", kind: "FORBIDDEN" });
      await expect(retireSpecialistProfile(db, colleague, made.id)).rejects.toMatchObject({
        code: "specialist_profile_not_creator",
      });
      // A colleague's run may still count a use of the version it started with.
      expect(await recordSpecialistProfileUse(db, { ...made, spaceId: a.spaceId })).toBe(true);

      await updateSpecialistProfile(db, a, made.id, { description: "newer" });
      expect(await recordSpecialistProfileUse(db, { ...made, spaceId: a.spaceId })).toBe(false);
      expect(await getSpecialistProfile(db, a.spaceId, made.id)).toMatchObject({
        useCount: 1,
        version: 2,
      });

      // An edit that read the profile before the update below is refused, not applied over it.
      const stale = await db.specialistProfile.findFirstOrThrow({ where: { id: made.id } });
      await updateSpecialistProfile(db, a, made.id, { instructions: "newer" });
      const readsStale = {
        specialistProfile: {
          findFirst: async () => stale,
          updateMany: db.specialistProfile.updateMany.bind(db.specialistProfile),
        },
      } as unknown as PrismaClient;
      await expect(
        updateSpecialistProfile(readsStale, a, made.id, { instructions: "older" }),
      ).rejects.toMatchObject({ code: "specialist_profile_changed", kind: "CONFLICT" });
    }));

  it("lists active profiles by recent use, then retired ones", () =>
    asA(async () => {
      const early = await createSpecialistProfile(db, a, input("Order early"));
      const late = await createSpecialistProfile(db, a, input("Order late"));
      const gone = await createSpecialistProfile(db, a, input("Order gone"));
      await recordSpecialistProfileUse(db, { ...early, spaceId: a.spaceId }, new Date(1_000));
      await recordSpecialistProfileUse(db, { ...late, spaceId: a.spaceId }, new Date(2_000));
      await retireSpecialistProfile(db, a, gone.id);

      const names = (await listSpecialistProfiles(db, a.spaceId, { retired: "include" }))
        .map((profile) => profile.name)
        .filter((name) => name.startsWith("Order "));
      expect(names).toEqual(["Order late", "Order early", "Order gone"]);
      const active = await listSpecialistProfiles(db, a.spaceId);
      expect(active.some((profile) => profile.name === "Order gone")).toBe(false);
    }));

  it("rejects an unreadable tool scope and skips only that row in a list", () =>
    asA(async () => {
      const broken = await createSpecialistProfile(db, a, input("Broken scope"));
      await createSpecialistProfile(db, a, input("Healthy scope"));
      await runAsSystem(
        "test corruption",
        () =>
          db.$executeRaw`UPDATE specialist_profiles SET "toolScope" = '{"web":true}'::jsonb WHERE id = ${broken.id}`,
      );
      const row = await db.specialistProfile.findFirstOrThrow({ where: { id: broken.id } });
      expect(() => readSpecialistProfile(row)).toThrow(/does not match its schema/);
      const names = (await listSpecialistProfiles(db, a.spaceId)).map((profile) => profile.name);
      expect(names).toContain("Healthy scope");
      expect(names).not.toContain("Broken scope");
    }));

  it("keeps a Space's profiles from another Space", async () => {
    const mine = await asA(() => createSpecialistProfile(db, a, input("Private to A")));
    await asB(async () => {
      expect(await db.specialistProfile.findFirst({ where: { id: mine.id } })).toBeNull();
      await expect(getSpecialistProfile(db, b.spaceId, mine.id)).rejects.toMatchObject({
        code: "specialist_profile_not_found",
      });
      await expect(getSpecialistProfile(db, a.spaceId, mine.id)).rejects.toMatchObject({
        code: "specialist_profile_not_found",
      });
    });
  });
});
