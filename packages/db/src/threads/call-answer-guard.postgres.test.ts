import { randomUUID } from "node:crypto";
import type { Actor, MessageBlock } from "@rakazo/contracts";
import { callClientNonce } from "@rakazo/core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { createDb } from "../database/client.js";
import { asSystem, runAsSystem, runAsTenant } from "../database/row-security.js";
import { provisionMessagingIdentity } from "../messaging/messaging.js";
import { createThreadMessage } from "./messages.js";
import { answerRunInput } from "./thread-ask.js";

const enabled = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);

describe.skipIf(!enabled)("answering a card from a call (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let system: PrismaClient;
  let close: () => Promise<void>;
  let actor: Actor;
  let botId: string;
  let threadId: string;
  const secretWriter = { store: vi.fn() };

  beforeAll(() => {
    const db = createDb(process.env.DATABASE_URL!);
    prisma = db.prisma;
    system = asSystem(prisma);
    close = async () => {
      await prisma.$disconnect();
      await db.pool.end();
    };
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    const identity = await runAsSystem("test fixture", () =>
      provisionMessagingIdentity(prisma, {
        provider: "test",
        address: `call-answer-${randomUUID()}`,
      }),
    );
    ({ botId, threadId } = identity);
    actor = { spaceId: identity.spaceId, userId: identity.userId } as Actor;
  });
  afterEach(async () => {
    if (!actor) return;
    await system.messagingIdentity.deleteMany({ where: { userId: actor.userId } });
    await system.organization.deleteMany({ where: { id: actor.spaceId } });
    await system.user.deleteMany({ where: { id: actor.userId } });
  });
  afterAll(async () => {
    await close?.();
  });

  async function waitingCard(card: MessageBlock, effect?: { id: string; kind: string }) {
    const task = await system.task.create({
      data: {
        spaceId: actor.spaceId,
        userId: actor.userId,
        botId,
        threadId,
        prompt: "Wait for the member",
        status: "waiting_input",
      },
    });
    const run = await system.run.create({
      data: {
        spaceId: actor.spaceId,
        userId: actor.userId,
        botId,
        threadId,
        taskId: task.id,
        status: "waiting_input",
        trigger: "user",
        checkpoint: JSON.stringify({ pending: true }),
      },
    });
    await system.attempt.create({ data: { runId: run.id, fence: 1, status: "waiting_input" } });
    if (effect)
      await system.externalEffect.create({
        data: {
          id: effect.id,
          spaceId: actor.spaceId,
          runId: run.id,
          idempotencyKey: effect.id,
          kind: effect.kind,
          status: "intended",
          request: {},
        },
      });
    const message = await createThreadMessage(system, {
      threadId,
      botId,
      runId: run.id,
      role: "bot",
      blocks: [card],
    });
    return { run, message };
  }

  const answer = (
    fixture: Awaited<ReturnType<typeof waitingCard>>,
    text: string,
    clientNonce?: string,
  ) =>
    runAsTenant(actor, () =>
      answerRunInput(
        prisma,
        {
          spaceId: actor.spaceId,
          threadId,
          runId: fixture.run.id,
          messageId: fixture.message.id,
          answeredByUserId: actor.userId,
          answer: text,
          ...(clientNonce ? { clientNonce } : {}),
        },
        undefined,
        secretWriter as never,
      ),
    );
  const fromCall = () => callClientNonce("call-1");

  async function expectUntouched(fixture: Awaited<ReturnType<typeof waitingCard>>) {
    expect(await system.run.findUniqueOrThrow({ where: { id: fixture.run.id } })).toMatchObject({
      status: "waiting_input",
    });
    expect(
      await system.message.findUniqueOrThrow({ where: { id: fixture.message.id } }),
    ).toMatchObject({ blocks: fixture.message.blocks });
    expect(await system.message.count({ where: { threadId, role: "user" } })).toBe(0);
    expect(
      await system.externalEffect.count({
        where: { runId: fixture.run.id, status: { in: ["approved", "denied"] } },
      }),
    ).toBe(0);
  }

  const approvalCard = (effectId: string): MessageBlock => ({
    kind: "ask",
    text: "Send this email?",
    status: "pending",
    approvalEffectId: effectId,
    actions: [
      { id: "allow", label: "Allow" },
      { id: "deny", label: "Deny" },
    ],
  });

  it("refuses to approve from a call and leaves the card waiting", async () => {
    const effectId = `effect-${randomUUID()}`;
    const fixture = await waitingCard(approvalCard(effectId), { id: effectId, kind: "send_email" });

    await expect(answer(fixture, "allow", fromCall())).rejects.toMatchObject({
      kind: "FORBIDDEN",
      code: "ANSWER_ON_SCREEN",
    });
    await expect(answer(fixture, "deny", fromCall())).rejects.toMatchObject({
      code: "ANSWER_ON_SCREEN",
    });

    await expectUntouched(fixture);
    expect(
      await system.externalEffect.findUniqueOrThrow({ where: { id: effectId } }),
    ).toMatchObject({ status: "intended" });
  });

  it("still approves the same card without a call nonce", async () => {
    const effectId = `effect-${randomUUID()}`;
    const fixture = await waitingCard(approvalCard(effectId), { id: effectId, kind: "send_email" });

    expect(await answer(fixture, "allow")).toBe(true);

    expect(
      await system.externalEffect.findUniqueOrThrow({ where: { id: effectId } }),
    ).toMatchObject({ status: "approved" });
    expect(await system.run.findUniqueOrThrow({ where: { id: fixture.run.id } })).toMatchObject({
      status: "queued",
    });
  });

  it("refuses to take a secret from a call and stores nothing", async () => {
    const fixture = await waitingCard(
      { kind: "ask", text: "What is the code?", status: "pending", input: "secret" },
      { id: `effect-${randomUUID()}`, kind: "request_secret" },
    );

    await expect(answer(fixture, "fake-secret-value", fromCall())).rejects.toMatchObject({
      code: "ANSWER_ON_SCREEN",
    });

    expect(secretWriter.store).not.toHaveBeenCalled();
    await expectUntouched(fixture);
    expect(await system.secret.count({ where: { userId: actor.userId } })).toBe(0);
  });

  it("still resumes a plain question from a call, and records the spoken answer", async () => {
    const fixture = await waitingCard({
      kind: "ask",
      text: "Which city?",
      status: "pending",
      actions: [
        { id: "choice-1", label: "Berlin" },
        { id: "choice-2", label: "Paris" },
      ],
    });

    expect(await answer(fixture, "Paris", fromCall())).toBe(true);

    expect(await system.run.findUniqueOrThrow({ where: { id: fixture.run.id } })).toMatchObject({
      status: "queued",
    });
    expect(await system.message.count({ where: { threadId, role: "user" } })).toBe(1);
  });
});
