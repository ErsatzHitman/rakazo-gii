import { randomBytes, randomUUID } from "node:crypto";
import { createRouterClient } from "@orpc/server";
import type { ArtifactStore, JobPublisher, SandboxProvider } from "@rakazo/adapter-kit";
import type { Actor, MessageBlock } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  asSystem,
  bootstrapUserSpace,
  createDb,
  createThreadEvents,
  createThreadMessageInTransaction,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("specialists of the Chief of Staff (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}-${randomBytes(3).toString("hex")}`;
  const users: string[] = [];
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let system: PrismaClient;
  let sequence = 0;

  const deps = () =>
    ({
      prisma,
      events: createThreadEvents(prisma),
      env: { agentRuntime: "scripted" },
      sandbox: { releaseScreen: async () => undefined } as unknown as SandboxProvider,
      home: {},
      jobs: { cancel: vi.fn(async () => undefined), enqueue: vi.fn() } as unknown as JobPublisher,
      artifacts: { remove: vi.fn() } as unknown as ArtifactStore,
      dataDir: "unused",
    }) as unknown as RouterDeps;
  const client = (actor: Actor) => createRouterClient(createRouter(deps()), { context: { actor } });

  async function signup(): Promise<Actor> {
    const userId = `sp${++sequence}-${suffix}`;
    users.push(userId);
    const email = `${userId}@rakazo.test`;
    await system.user.create({ data: { id: userId, name: userId, email, emailVerified: false } });
    const { spaceId } = await bootstrapUserSpace(system, { id: userId });
    return { userId, spaceId, email, isDeploymentOwner: false };
  }

  /** A Space with its Chief of Staff, and that Chief's conversation. */
  async function space() {
    const actor = await signup();
    const chiefId = (await client(actor).spaces.list()).current.bots[0]!.id;
    const thread = await system.thread.findUniqueOrThrow({ where: { botId: chiefId } });
    return { actor, chiefId, threadId: thread.id };
  }

  type Scene = Awaited<ReturnType<typeof space>>;

  /** A specialist as `startBackgroundHelper` leaves it: a card in the chat, and a run of its own. */
  async function specialist(
    scene: Scene,
    input: {
      name: string;
      status: string;
      card?: Partial<Extract<MessageBlock, { kind: "subagent" }>>;
      completedAt?: Date;
      userId?: string;
      profile?: { id: string; version: number };
    },
  ) {
    const { actor, chiefId, threadId } = scene;
    const card: MessageBlock = {
      kind: "subagent",
      agentId: randomUUID(),
      name: input.name,
      task: `Brief for ${input.name}`,
      status: "running",
      ...input.card,
    };
    const message = await system.$transaction((tx) =>
      createThreadMessageInTransaction(tx, {
        threadId,
        role: "bot",
        blocks: [card],
        botId: chiefId,
        markUnread: false,
      }),
    );
    const helperThread = await system.thread.create({
      data: { spaceId: actor.spaceId, userId: actor.userId, helperBotId: chiefId },
    });
    const task = await system.task.create({
      data: {
        spaceId: actor.spaceId,
        botId: chiefId,
        threadId: helperThread.id,
        userId: actor.userId,
        prompt: "brief",
        status: "queued",
      },
    });
    const run = await system.run.create({
      data: {
        spaceId: actor.spaceId,
        botId: chiefId,
        threadId: helperThread.id,
        taskId: task.id,
        userId: input.userId ?? actor.userId,
        status: input.status,
        trigger: "helper",
        sourceMessageId: message.id,
        startedAt: new Date(),
        completedAt: input.completedAt,
        specialistProfileId: input.profile?.id,
        specialistProfileVersion: input.profile?.version,
      },
    });
    return { run, message, helperThread };
  }

  const progress = (
    scene: Scene,
    made: Awaited<ReturnType<typeof specialist>>,
    seq: number,
    payload: object,
  ) =>
    system.event.create({
      data: {
        spaceId: scene.actor.spaceId,
        threadId: made.helperThread.id,
        botId: scene.chiefId,
        seq,
        type: "thread.progress",
        runId: made.run.id,
        payload,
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

  it("lists working specialists first, then the latest that ended in the past day", async () => {
    const scene = await space();
    const hour = 60 * 60 * 1000;
    const running = await specialist(scene, { name: "Researcher", status: "running" });
    const waiting = await specialist(scene, { name: "Deck builder", status: "waiting_input" });
    const done = await specialist(scene, {
      name: "Analyst",
      status: "completed",
      completedAt: new Date(Date.now() - hour),
      card: { status: "completed", result: "Three venues fit the budget." },
    });
    const stopped = await specialist(scene, {
      name: "Scout",
      status: "cancelled",
      completedAt: new Date(Date.now() - 2 * hour),
      card: { status: "failed", result: "stopped" },
    });
    await specialist(scene, {
      name: "Old",
      status: "completed",
      completedAt: new Date(Date.now() - 25 * hour),
      card: { status: "completed", result: "ancient" },
    });
    // A specialist of another Space's Chief never shows here.
    await specialist(await space(), { name: "Elsewhere", status: "running" });
    await progress(scene, running, 1, { text: "Searching.\nFound two sources", streaming: true });
    await progress(scene, running, 2, { delta: " and a third", streaming: true });

    const rows = await client(scene.actor).specialists.list();

    expect(rows.map((row) => [row.name, row.status])).toEqual([
      ["Deck builder", "waiting"],
      ["Researcher", "running"],
      ["Analyst", "completed"],
      ["Scout", "stopped"],
    ]);
    expect(rows.find((row) => row.name === "Researcher")).toMatchObject({
      runId: running.run.id,
      cardMessageId: running.message.id,
      task: "Brief for Researcher",
      progress: "Found two sources and a third",
      result: null,
      endedAt: null,
    });
    expect(rows.find((row) => row.runId === waiting.run.id)?.progress).toBeNull();
    expect(rows.find((row) => row.runId === done.run.id)).toMatchObject({
      progress: null,
      result: "Three venues fit the budget.",
      endedAt: expect.any(String),
    });
    expect(rows.find((row) => row.runId === stopped.run.id)?.result).toBeNull();
  });

  it("names the saved specialist a helper started from, with the version it started with", async () => {
    const scene = await space();
    const profile = await system.specialistProfile.create({
      data: {
        spaceId: scene.actor.spaceId,
        userId: scene.actor.userId,
        name: "Research analyst",
        description: "Finds sources",
        instructions: "Cite everything.",
        version: 3,
      },
    });
    await specialist(scene, {
      name: "Venue scout",
      status: "running",
      profile: { id: profile.id, version: 2 },
    });
    await specialist(scene, { name: "One-off", status: "running" });
    await system.specialistProfile.update({ where: { id: profile.id }, data: { name: "Analyst" } });

    const rows = await client(scene.actor).specialists.list();

    expect(
      rows.map((row) => [row.name, row.profileId, row.profileName, row.profileVersion]),
    ).toEqual(
      expect.arrayContaining([
        ["Venue scout", profile.id, "Analyst", 2],
        ["One-off", null, null, null],
      ]),
    );
  });

  it("opens a specialist's own conversation for the person whose run it is", async () => {
    const scene = await space();
    const made = await specialist(scene, {
      name: "Researcher",
      status: "completed",
      completedAt: new Date(),
      card: { status: "completed", result: "Report" },
    });
    await system.$transaction((tx) =>
      createThreadMessageInTransaction(tx, {
        threadId: made.helperThread.id,
        role: "bot",
        blocks: [
          { kind: "steps", steps: [{ label: "Searched the web", count: 2 }] },
          { kind: "text", text: "Report" },
        ],
        botId: scene.chiefId,
        runId: made.run.id,
        markUnread: false,
      }),
    );

    const detail = await client(scene.actor).specialists.get({ runId: made.run.id });

    expect(detail).toMatchObject({ name: "Researcher", status: "completed", result: "Report" });
    expect(detail.transcript?.map((message) => message.blocks.map((block) => block.kind))).toEqual([
      ["steps", "text"],
    ]);
  });

  it("keeps the transcript of another person's specialist to them", async () => {
    const scene = await space();
    const teammate = await signup();
    const made = await specialist(scene, {
      name: "Researcher",
      status: "running",
      userId: teammate.userId,
    });

    const detail = await client(scene.actor).specialists.get({ runId: made.run.id });

    expect(detail).toMatchObject({ name: "Researcher", status: "running", transcript: null });
  });

  it("does not find a specialist of another Space", async () => {
    const scene = await space();
    const foreign = await specialist(await space(), { name: "Elsewhere", status: "running" });
    const missing = { code: "specialist_not_found" };
    await expect(
      client(scene.actor).specialists.get({ runId: foreign.run.id }),
    ).rejects.toMatchObject(missing);
    await expect(
      client(scene.actor).specialists.stop({ runId: foreign.run.id }),
    ).rejects.toMatchObject(missing);
    await expect(
      client(scene.actor).specialists.get({ runId: "no-such-run" }),
    ).rejects.toMatchObject(missing);
    expect(await system.run.findUniqueOrThrow({ where: { id: foreign.run.id } })).toMatchObject({
      status: "running",
    });
  });

  it("stops a specialist, which then reads as stopped", async () => {
    const scene = await space();
    const made = await specialist(scene, { name: "Researcher", status: "running" });

    await client(scene.actor).specialists.stop({ runId: made.run.id });

    expect(await system.run.findUniqueOrThrow({ where: { id: made.run.id } })).toMatchObject({
      status: "cancelled",
    });
    const [row] = await client(scene.actor).specialists.list();
    expect(row).toMatchObject({ runId: made.run.id, status: "stopped", result: null });
  });

  it("signals once on opening a specialist's stream", async () => {
    const scene = await space();
    const made = await specialist(scene, { name: "Researcher", status: "running" });
    const controller = new AbortController();
    const stream = await client(scene.actor).specialists.subscribe(
      { runId: made.run.id },
      { signal: controller.signal },
    );
    const first = await stream.next();
    controller.abort();
    expect(first.value).toEqual({ type: "change" });
  });
});
