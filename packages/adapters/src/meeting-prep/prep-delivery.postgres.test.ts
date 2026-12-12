import { randomUUID } from "node:crypto";
import {
  ASSIGNED_HELPER_NONCE_PREFIX,
  ASSIGNED_RESULT_NONCE_PREFIX,
  BACKGROUND_HELPER_TRIGGER,
  HELPER_RESULT_TRIGGER,
} from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  asSystem,
  CHIEF_KIND,
  createDb,
  provisionMessagingIdentity,
  runAsSystem,
} from "@rakazo/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { PREP_NOTE_START } from "./meeting-prep.prompt.js";
import { checkPrepDelivery, endPrepRun, PREP_TOOL_SCOPE } from "./prep-delivery.js";
import { prepKey } from "./prep-source.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;

const MINUTE = 60_000;
const cal = { connectorId: "composio", app: "outlook", calendarId: "cal-a" };

describePostgres("the delivery guarantee of a meeting preparation (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let owner: { userId: string; spaceId: string; botId: string; threadId: string };
  const address = `prep-${randomUUID()}@rakazo.test`;
  const queued: Array<{ name: string; runAt?: Date }> = [];
  const notify = vi.fn(async () => undefined);
  const send = vi.fn(async () => undefined);
  const inMinutes = (minutes: number) => new Date(Date.now() + minutes * MINUTE);
  const deps = () =>
    ({
      prisma: system,
      jobs: {
        enqueue: async (job: { name: string; runAt?: Date }) => {
          queued.push(job);
        },
      },
      events: { notify, publishChatAlert: async () => undefined },
      notifications: { send },
    }) as unknown as ExecutorDeps;

  async function preparation(startsInMinutes: number) {
    const routine = await system.routine.create({
      data: {
        spaceId: owner.spaceId,
        botId: owner.botId,
        userId: owner.userId,
        threadId: owner.threadId,
        name: "Prepare",
        prompt: `Prepare.\n${PREP_NOTE_START}\n{"secret":"event text"}`,
        crons: ["@once"],
        active: false,
        lastRunAt: new Date(),
        endsAt: inMinutes(startsInMinutes),
        timezone: "UTC",
        taskKey: prepKey(cal, randomUUID()),
      },
    });
    const task = await system.task.create({
      data: {
        spaceId: owner.spaceId,
        botId: owner.botId,
        userId: owner.userId,
        threadId: owner.threadId,
        prompt: routine.prompt,
        status: "running",
      },
    });
    const run = (status: string) =>
      system.run.create({
        data: {
          spaceId: owner.spaceId,
          botId: owner.botId,
          threadId: owner.threadId,
          userId: owner.userId,
          taskId: task.id,
          status,
          trigger: "routine",
          routineId: routine.id,
          specialistToolScope: [...PREP_TOOL_SCOPE],
        },
      });
    return { routine, task, run };
  }
  const botMessage = async (runId: string) =>
    system.message.create({
      data: {
        seq:
          ((
            await system.message.aggregate({
              where: { threadId: owner.threadId },
              _max: { seq: true },
            })
          )._max.seq ?? 0) + 1000,
        threadId: owner.threadId,
        botId: owner.botId,
        role: "bot",
        runId,
        blocks: [{ kind: "text", text: "Briefing" }],
      },
    });
  const fallbacks = (routineId: string) =>
    system.message.count({
      where: {
        threadId: owner.threadId,
        clientNonce: { startsWith: `prep-fallback:${routineId}` },
      },
    });

  beforeAll(async () => {
    db = createDb(url!);
    system = asSystem(db.prisma);
    owner = (await runAsSystem("prep delivery fixture", () =>
      provisionMessagingIdentity(db.prisma, { provider: "email", address }),
    ))!;
    await system.bot.update({ where: { id: owner.botId }, data: { kind: CHIEF_KIND } });
  });
  beforeEach(async () => {
    await system.routine.deleteMany({ where: { botId: owner.botId } });
    queued.length = 0;
    notify.mockClear();
    send.mockClear();
  });
  afterAll(async () => {
    if (owner) {
      await system.routine.deleteMany({ where: { botId: owner.botId } });
      await system.messagingIdentity.deleteMany({ where: { address } });
      await system.user.deleteMany({ where: { id: owner.userId } });
    }
    if (db) {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });

  it("waits while a healthy run is working, and checks again soon", async () => {
    const { routine, run } = await preparation(12);
    await run("running");
    await checkPrepDelivery(deps(), routine.id, new Date());
    expect(await fallbacks(routine.id)).toBe(0);
    expect(queued).toHaveLength(1);
    expect(queued[0]!.name).toBe("routine.prep-check");
  });

  it.each(["completed", "failed"] as const)(
    "checks the specialist outcome before treating a reply as a briefing (%s)",
    async (status) => {
      const { routine, run } = await preparation(12);
      const dispatch = await run("completed");
      const { spaceId, botId, threadId, userId } = owner;
      const scope = { spaceId, botId, threadId, userId };
      await system.run.update({
        where: { id: dispatch.id },
        data: { specialistProfileId: "meeting-specialist" },
      });
      const task = await system.task.create({
        data: { ...scope, prompt: routine.prompt, status: "running" },
      });
      const helper = await system.run.create({
        data: {
          ...scope,
          taskId: task.id,
          trigger: BACKGROUND_HELPER_TRIGGER,
          status: "running",
          delegatedFromRunId: dispatch.id,
          clientNonce: ASSIGNED_HELPER_NONCE_PREFIX + dispatch.id,
        },
      });
      await checkPrepDelivery(deps(), routine.id);
      expect(await fallbacks(routine.id)).toBe(0);
      expect((await system.task.findUniqueOrThrow({ where: { id: task.id } })).prompt).toBe(
        routine.prompt,
      );
      await system.run.update({
        where: { id: helper.id },
        data: { status, botOutcomeReturnedAt: new Date() },
      });
      const result = await system.run.create({
        data: {
          ...scope,
          taskId: task.id,
          trigger: HELPER_RESULT_TRIGGER,
          status: "completed",
          delegatedFromRunId: helper.id,
          clientNonce: ASSIGNED_RESULT_NONCE_PREFIX + helper.id,
        },
      });
      await botMessage(result.id);
      await checkPrepDelivery(deps(), routine.id);
      expect(await fallbacks(routine.id)).toBe(status === "completed" ? 0 : 1);
      expect(
        (await system.task.findUniqueOrThrow({ where: { id: task.id } })).prompt,
      ).not.toContain(PREP_NOTE_START);
    },
  );

  it("posts the reminder once when a run is still going in the last two minutes", async () => {
    const { routine, run } = await preparation(1.5);
    await run("running");
    await checkPrepDelivery(deps(), routine.id);
    await checkPrepDelivery(deps(), routine.id);
    expect(await fallbacks(routine.id)).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("posts the reminder when a run failed after a partial reply, or finished silent", async () => {
    const failed = await preparation(8);
    const failedRun = await failed.run("failed");
    await botMessage(failedRun.id);
    await checkPrepDelivery(deps(), failed.routine.id);
    expect(await fallbacks(failed.routine.id)).toBe(1);

    const silent = await preparation(8);
    await silent.run("completed");
    await checkPrepDelivery(deps(), silent.routine.id);
    expect(await fallbacks(silent.routine.id)).toBe(1);
  });

  it("posts nothing when a completed run delivered its briefing", async () => {
    const { routine, run } = await preparation(8);
    await botMessage((await run("completed")).id);
    await checkPrepDelivery(deps(), routine.id);
    expect(await fallbacks(routine.id)).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it("posts one reminder when no run ever started, and only to the owner, with no event or mail text", async () => {
    const { routine } = await preparation(8);
    await checkPrepDelivery(deps(), routine.id);
    const message = await system.message.findFirstOrThrow({
      where: {
        threadId: owner.threadId,
        clientNonce: { startsWith: `prep-fallback:${routine.id}` },
      },
    });
    expect(JSON.stringify(message.blocks)).not.toContain("event text");
    expect(JSON.stringify(message.blocks)).toContain("I could not prepare notes");
    for (const [, target] of send.mock.calls as unknown as Array<[unknown, { userId: string }]>)
      expect(target.userId).toBe(owner.userId);
  });

  it("posts a reminder for each firing of a row armed again, and none for a firing not yet claimed", async () => {
    const { routine } = await preparation(8);
    await checkPrepDelivery(deps(), routine.id);
    await checkPrepDelivery(deps(), routine.id);
    await system.routine.update({ where: { id: routine.id }, data: { lastRunAt: null } });
    await checkPrepDelivery(deps(), routine.id);
    expect(await fallbacks(routine.id)).toBe(1);
    await system.routine.update({
      where: { id: routine.id },
      data: { lastRunAt: new Date(Date.now() + 1000) },
    });
    await checkPrepDelivery(deps(), routine.id);
    await checkPrepDelivery(deps(), routine.id);
    expect(await fallbacks(routine.id)).toBe(2);
  });

  it("posts no reminder for a run the owner stopped, and scrubs its outside text", async () => {
    const { routine, task, run } = await preparation(8);
    await run("cancelled");
    await checkPrepDelivery(deps(), routine.id);
    expect(await fallbacks(routine.id)).toBe(0);
    expect((await system.task.findUniqueOrThrow({ where: { id: task.id } })).prompt).not.toContain(
      "event text",
    );
  });

  it("scrubs a stopped run of an earlier firing even after the row is armed again", async () => {
    const { routine, task, run } = await preparation(8);
    await run("cancelled");
    await system.routine.update({ where: { id: routine.id }, data: { lastRunAt: null } });
    await checkPrepDelivery(deps(), routine.id);
    expect((await system.task.findUniqueOrThrow({ where: { id: task.id } })).prompt).not.toContain(
      "event text",
    );
  });

  it("looks again later at a run still going once the reminder is posted or the meeting began", async () => {
    const { routine, run } = await preparation(1.5);
    await run("running");
    await checkPrepDelivery(deps(), routine.id);
    expect(await fallbacks(routine.id)).toBe(1);
    expect(queued.map((job) => job.name)).toEqual(["routine.prep-check"]);
    queued.length = 0;
    await checkPrepDelivery(deps(), routine.id, inMinutes(5));
    expect(queued.map((job) => job.name)).toEqual(["routine.prep-check"]);
  });

  it("does nothing once the meeting has started or the routine is not a preparation", async () => {
    const started = await preparation(8);
    await checkPrepDelivery(deps(), started.routine.id, inMinutes(9));
    expect(await fallbacks(started.routine.id)).toBe(0);
    const plain = await system.routine.create({
      data: {
        spaceId: owner.spaceId,
        botId: owner.botId,
        userId: owner.userId,
        threadId: owner.threadId,
        name: "Daily",
        prompt: "p",
        crons: ["0 9 * * *"],
        endsAt: inMinutes(8),
      },
    });
    await checkPrepDelivery(deps(), plain.id);
    expect(await fallbacks(plain.id)).toBe(0);
  });

  it("scrubs the outside text from the task and asks for the check now when the run ends", async () => {
    const { routine, task, run } = await preparation(8);
    const ended = await run("completed");
    await endPrepRun(deps(), { ...ended, taskId: task.id });
    expect((await system.task.findUniqueOrThrow({ where: { id: task.id } })).prompt).not.toContain(
      "event text",
    );
    expect(queued.map((job) => job.name)).toEqual(["routine.prep-check"]);
    expect(routine.id).toBeTruthy();
  });
});
