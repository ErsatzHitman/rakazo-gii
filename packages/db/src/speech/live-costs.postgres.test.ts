import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { createDb } from "../database/client.js";
import { asSystem, runAsTenant } from "../database/row-security.js";
import {
  admitSpeech,
  extendSpeechReservation,
  recordSpeechProviderRequest,
  remainingSpeechAllowance,
  settleOrphanedLiveSpeech,
  settleSpeech,
} from "./costs.js";

const suite = process.env.VERIFY_DATABASE && process.env.DATABASE_URL ? describe : describe.skip;
suite("live speech reservations (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let settings: { modelCreditsEnabled: boolean } | null;
  const suffix = `${process.pid}-${Date.now()}`;
  const organizationId = `live-speech-organization-${suffix}`;
  const actor = { userId: "live-speech-account", spaceId: `live-speech-space-${suffix}` };
  // A $15 plan includes 20%: $3 of speech.
  const limit = 3_000_000n;
  const block = 1_000_000;
  const price = {
    model: "live-model",
    unit: "seconds" as const,
    microsPerUnit: 10,
    maxRequestMicros: block,
    source: "https://pricing.example/live",
    version: "test-v1",
  };
  const admit = (afterAdmit?: Parameters<typeof admitSpeech>[5]) =>
    runAsTenant(actor, () =>
      admitSpeech(db.prisma, actor, "test-provider", "live", price, afterAdmit),
    );
  const extend = (id: string, micros = block) =>
    runAsTenant(actor, () => extendSpeechReservation(db.prisma, id, micros));
  const row = (id: string) => system.speechCost.findUniqueOrThrow({ where: { id } });
  async function used() {
    return limit - (await remainingSpeechAllowance(system, actor.spaceId))!;
  }

  beforeAll(async () => {
    db = createDb(process.env.DATABASE_URL!);
    system = asSystem(db.prisma);
    settings = await system.deploymentSettings.findUnique({
      where: { id: "default" },
      select: { modelCreditsEnabled: true },
    });
    await system.deploymentSettings.upsert({
      where: { id: "default" },
      create: { id: "default", modelCreditsEnabled: true },
      update: { modelCreditsEnabled: true },
    });
    await system.organization.create({
      data: {
        id: organizationId,
        name: organizationId,
        slug: organizationId,
        createdAt: new Date(),
      },
    });
    await system.space.create({ data: { id: actor.spaceId, organizationId, name: "General" } });
    await system.billingAccount.create({
      data: {
        organizationId,
        customerId: `live-speech-customer-${suffix}`,
        status: "active",
        byokTier: "standard",
        byokPriceCents: 1_500,
        byokInterval: "month",
        currentPeriodStartsAt: new Date(Date.now() - 86_400_000),
        currentPeriodEndsAt: new Date(Date.now() + 29 * 86_400_000),
      },
    });
  });
  beforeEach(async () => {
    await system.speechCost.deleteMany({ where: { spaceId: actor.spaceId } });
  });
  afterAll(async () => {
    await system.speechCost.deleteMany({ where: { spaceId: actor.spaceId } });
    await system.billingAccount.deleteMany({ where: { organizationId } });
    await system.space.deleteMany({ where: { id: actor.spaceId } });
    await system.organization.deleteMany({ where: { id: organizationId } });
    if (settings)
      await system.deploymentSettings.update({ where: { id: "default" }, data: settings });
    else await system.deploymentSettings.delete({ where: { id: "default" } });
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  it("runs the admission callback in the reservation's transaction, with the new row's id", async () => {
    let seen: string | undefined;
    const id = await admit(async (tx, rowId) => {
      seen = rowId;
      // The reservation is already visible to its own transaction.
      const [found] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM speech_costs WHERE id = ${rowId}`;
      expect(found?.id).toBe(rowId);
    });
    expect(seen).toBe(id);
    expect(await row(id)).toMatchObject({ operation: "live", state: "pending" });
  });

  it("admits nothing when the callback fails, so no reservation outlives its backup job", async () => {
    await expect(
      admit(async () => {
        throw new Error("backup job refused");
      }),
    ).rejects.toThrow("backup job refused");
    expect(await system.speechCost.count({ where: { spaceId: actor.spaceId } })).toBe(0);
    expect(await used()).toBe(0n);
  });

  it("extends a pending reservation while the allowance lasts, then says no", async () => {
    const id = await admit();

    expect(await extend(id)).toBe(true);
    expect(await extend(id)).toBe(true);
    expect(await used()).toBe(limit);
    expect(await row(id)).toMatchObject({
      reservedMicros: 3_000_000n,
      accountedMicros: 3_000_000n,
    });

    expect(await extend(id)).toBe(false);
    expect(await used()).toBe(limit);
  });

  it("shares the allowance fairly between concurrent extensions", async () => {
    const ids = await Promise.all([admit(), admit()]);
    const results = await Promise.all(ids.flatMap((id) => [extend(id), extend(id)]));

    // Two blocks are reserved, the allowance holds only one more.
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await used()).toBe(limit);
  });

  it("leaves a settled reservation alone and refuses another account's", async () => {
    const id = await admit();
    await runAsTenant(actor, () =>
      settleSpeech(db.prisma, id, { model: price.model, unit: "seconds", units: 5 }),
    );
    expect(await extend(id)).toBe(false);
    expect(await used()).toBe(50n);

    const other = { ...actor, userId: "another-account" };
    const live = await admit();
    await expect(
      runAsTenant(other, () => extendSpeechReservation(db.prisma, live, block)),
    ).rejects.toMatchObject({ kind: "FORBIDDEN" });
  });

  it("settles once: a retry writes no second ledger row", async () => {
    const id = await admit();
    const usage = { model: price.model, unit: "seconds" as const, units: 12 };

    await runAsTenant(actor, () => settleSpeech(db.prisma, id, usage, "fake-session"));
    await runAsTenant(actor, () => settleSpeech(db.prisma, id, usage, "fake-session"));

    expect(await used()).toBe(120n);
    expect(await system.speechCost.count({ where: { spaceId: actor.spaceId } })).toBe(1);
    expect(await row(id)).toMatchObject({ state: "estimated", costMicros: 120n, units: 12 });
  });

  it("records the provider's session id on a pending row only, and for its owner only", async () => {
    const id = await admit();
    await runAsTenant(actor, () => recordSpeechProviderRequest(db.prisma, id, "fake-session"));
    expect((await row(id)).providerRequestId).toBe("fake-session");

    await expect(
      runAsTenant({ ...actor, userId: "another-account" }, () =>
        recordSpeechProviderRequest(db.prisma, id, "other"),
      ),
    ).rejects.toMatchObject({ kind: "FORBIDDEN" });

    await runAsTenant(actor, () =>
      settleSpeech(db.prisma, id, { model: price.model, unit: "seconds", units: 1 }),
    );
    await runAsTenant(actor, () => recordSpeechProviderRequest(db.prisma, id, "late"));
    expect((await row(id)).providerRequestId).toBe("fake-session");
  });

  describe("orphan backup", () => {
    const settleLater = (id: string, afterSeconds: number, maxSeconds = 1800) =>
      runAsTenant(actor, async () => {
        const { createdAt } = await row(id);
        return settleOrphanedLiveSpeech(
          db.prisma,
          id,
          maxSeconds,
          new Date(createdAt.getTime() + afterSeconds * 1000),
        );
      });

    it("settles a session that never opened at zero", async () => {
      const id = await admit();

      await settleLater(id, 1920);

      expect(await row(id)).toMatchObject({ state: "estimated", costMicros: 0n, units: 0 });
      expect(await used()).toBe(0n);
    });

    it("settles an opened session at its estimated length, never more than allowed", async () => {
      const shortId = await admit();
      await runAsTenant(actor, () => recordSpeechProviderRequest(db.prisma, shortId, "fake-1"));
      await settleLater(shortId, 90);
      expect(await row(shortId)).toMatchObject({ state: "estimated", units: 90, costMicros: 900n });

      const longId = await admit();
      await runAsTenant(actor, () => recordSpeechProviderRequest(db.prisma, longId, "fake-2"));
      await settleLater(longId, 99_999, 600);
      expect(await row(longId)).toMatchObject({ units: 600, costMicros: 6000n });
    });

    it("leaves a row that settled meanwhile, and one that does not exist", async () => {
      const id = await admit();
      await runAsTenant(actor, () =>
        settleSpeech(db.prisma, id, { model: price.model, unit: "seconds", units: 3 }),
      );

      await settleLater(id, 5000);
      await runAsTenant(actor, () => settleOrphanedLiveSpeech(db.prisma, "missing-row", 60));

      expect(await row(id)).toMatchObject({ units: 3, costMicros: 30n });
    });
  });
});
