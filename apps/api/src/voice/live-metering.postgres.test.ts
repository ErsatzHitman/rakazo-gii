import { liveSettleJobKey } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import { asSystem, createDb, remainingSpeechAllowance, runAsTenant } from "@rakazo/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LivePrice } from "../calls/live/live-seams.js";
import { createLiveMeter } from "./live-metering.js";

const suite = process.env.VERIFY_DATABASE && process.env.DATABASE_URL ? describe : describe.skip;
suite("operator-funded live call metering (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let settings: { modelCreditsEnabled: boolean } | null;
  const suffix = `${process.pid}-${Date.now()}`;
  const organizationId = `live-meter-organization-${suffix}`;
  const actor = {
    userId: "live-meter-account",
    spaceId: `live-meter-space-${suffix}`,
  } as Actor;
  // A $15 plan includes $3 of speech: five blocks at this price.
  const limit = 3_000_000n;
  const block = 600_000n;
  const price: LivePrice = {
    model: "live-model",
    unit: "seconds",
    microsPerUnit: 5000,
    startupSeconds: 2,
    blockSeconds: 120,
    source: "https://pricing.example/live",
    version: "test-v1",
  };
  const jobs = {
    enqueue: vi.fn(async () => undefined),
    enqueueIn: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
  };
  const meter = () => createLiveMeter({ prisma: db.prisma, jobs: jobs as never });
  const admit = (options: Partial<{ price: LivePrice; maxSeconds: number }> = {}) =>
    runAsTenant(actor, () =>
      meter().admit(actor, {
        callId: "fake-call",
        sessionId: "fake-session",
        provider: "test-provider",
        price,
        maxSeconds: 1800,
        ...options,
      }),
    );
  const row = (id: string) => asSystem(db.prisma).speechCost.findUniqueOrThrow({ where: { id } });
  const inTenant = <T>(work: () => Promise<T>) => runAsTenant(actor, work);

  beforeAll(async () => {
    db = createDb(process.env.DATABASE_URL!);
    const system = asSystem(db.prisma);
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
        customerId: `live-meter-customer-${suffix}`,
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
    vi.clearAllMocks();
    await asSystem(db.prisma).speechCost.deleteMany({ where: { spaceId: actor.spaceId } });
  });
  afterAll(async () => {
    const system = asSystem(db.prisma);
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

  it("reserves one block and queues the backup settle in the same transaction", async () => {
    const session = await admit({ maxSeconds: 1800 });

    expect(await row(session.id)).toMatchObject({
      operation: "live",
      callId: "fake-call",
      state: "pending",
      reservedMicros: block,
      pricingVersion: "test-v1",
    });
    expect(jobs.enqueueIn).toHaveBeenCalledOnce();
    const [tx, job] = jobs.enqueueIn.mock.calls[0] as unknown as [
      unknown,
      { name: string; payload: unknown; replaceKey?: string },
    ];
    expect(tx).toBeTruthy();
    expect(job).toMatchObject({
      name: "live.settle",
      payload: { speechCostId: session.id, userId: actor.userId, maxSeconds: 1800 },
    });
  });

  it("reserves nothing when the backup job cannot be queued", async () => {
    jobs.enqueueIn.mockRejectedValueOnce(new Error("queue unavailable"));

    await expect(admit()).rejects.toThrow("queue unavailable");

    expect(await asSystem(db.prisma).speechCost.count({ where: { spaceId: actor.spaceId } })).toBe(
      0,
    );
    expect(await remainingSpeechAllowance(asSystem(db.prisma), actor.spaceId)).toBe(limit);
  });

  it("says whether a block still fits the allowance", async () => {
    expect(await inTenant(() => meter().canAdmit(actor, price))).toBe(true);
    const session = await admit();
    for (let extended = 1; extended < 5; extended++)
      expect(await inTenant(() => session.extend())).toBe(true);

    expect(await inTenant(() => meter().canAdmit(actor, price))).toBe(false);
    expect(await inTenant(() => meter().canAdmit(actor, { ...price, microsPerUnit: 0 }))).toBe(
      false,
    );
  });

  it("extends block by block until the allowance refuses, then ends softly", async () => {
    const session = await admit();

    const results = await inTenant(async () => {
      const outcomes: boolean[] = [];
      for (let attempt = 0; attempt < 6; attempt++) outcomes.push(await session.extend());
      return outcomes;
    });

    expect(results).toEqual([true, true, true, true, false, false]);
    expect(await row(session.id)).toMatchObject({ reservedMicros: limit, accountedMicros: limit });
  });

  it("lets two calls compete for the last block without reserving it twice", async () => {
    const [first, second] = await Promise.all([admit(), admit()]);
    await inTenant(async () => {
      for (let extended = 0; extended < 2; extended++) await first.extend();
    });

    // Four of the five blocks are reserved.
    const [a, b] = await inTenant(() => Promise.all([first.extend(), second.extend()]));

    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect(await remainingSpeechAllowance(asSystem(db.prisma), actor.spaceId)).toBe(0n);
  });

  it("settles the provider's seconds once, and cancels the backup job", async () => {
    const session = await admit();
    await inTenant(() => session.opened("fake-provider-session"));

    await inTenant(() =>
      session.settle({ seconds: 42, activeSeconds: 42, pausedSeconds: 0 } as never, 50),
    );
    await inTenant(() => session.settle(undefined, 9999));

    expect(await row(session.id)).toMatchObject({
      state: "estimated",
      units: 42,
      costMicros: 210_000n,
      providerRequestId: "fake-provider-session",
    });
    expect(jobs.cancel).toHaveBeenCalledWith(liveSettleJobKey(session.id));
    expect(await remainingSpeechAllowance(asSystem(db.prisma), actor.spaceId)).toBe(
      limit - 210_000n,
    );
  });

  it("charges standby seconds at the standby rate", async () => {
    const session = await admit({ price: { ...price, standbyMicrosPerUnit: 500 } });
    await inTenant(() => session.opened("fake-provider-session"));

    await inTenant(() =>
      session.settle({ seconds: 40, activeSeconds: 10, pausedSeconds: 30 } as never, 40),
    );

    // Ten seconds at the full rate plus thirty at a tenth of it.
    expect(await row(session.id)).toMatchObject({ units: 13, costMicros: 65_000n });
  });

  it("estimates from the wall clock and startup when the provider reports no usage", async () => {
    const session = await admit();
    await inTenant(() => session.opened("fake-provider-session"));

    await inTenant(() => session.settle(undefined, 30));

    expect(await row(session.id)).toMatchObject({ state: "estimated", units: 32 });
  });

  it("charges nothing for a call whose provider session never opened", async () => {
    const session = await admit();

    await inTenant(() => session.settle(undefined, 30));

    expect(await row(session.id)).toMatchObject({ state: "estimated", units: 0, costMicros: 0n });
    expect(await remainingSpeechAllowance(asSystem(db.prisma), actor.spaceId)).toBe(limit);
  });

  it("keeps the reservation of a token-priced call, whose cost cannot be derived", async () => {
    const session = await admit({ price: { ...price, unit: "tokens", microsPerUnit: 10 } });
    await inTenant(() => session.opened("fake-provider-session"));

    await inTenant(() =>
      session.settle({ seconds: 5, inputTokens: 300, outputTokens: 200 } as never, 5),
    );

    expect(await row(session.id)).toMatchObject({
      state: "unresolved",
      unit: "tokens",
      accountedMicros: 72_000n,
    });
  });
});
