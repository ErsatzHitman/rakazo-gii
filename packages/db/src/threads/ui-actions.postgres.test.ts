import type { MessageBlock, UiSurface } from "@rakazo/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { createDb } from "../database/client.js";
import { asSystem, runAsSystem, runAsTenant } from "../database/row-security.js";
import { provisionMessagingIdentity } from "../messaging/messaging.js";
import { reopenUiAction, submitUiAction, UiActionError } from "./ui-actions.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE === "1" && databaseUrl ? describe : describe.skip;

const SURFACE: UiSurface = {
  title: "Trip",
  root: "form",
  components: [
    { id: "form", type: "Column", children: ["nights", "book", "peek"] },
    { id: "nights", type: "NumberField", label: "Nights", bind: "/nights", min: 1, max: 14 },
    { id: "book", type: "Button", label: "Book", action: "book" },
    { id: "peek", type: "Button", label: "Peek", action: "peek" },
  ],
  data: { nights: 2 },
  actions: {
    book: { type: "submit" },
    peek: { type: "submit", once: false },
  },
};

describePostgres("ui actions (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let system: PrismaClient;
  let close: () => Promise<void>;
  let provisioned = false;
  let userId: string;
  let spaceId: string;
  let botId: string;
  let threadId: string;
  let messageId: string;
  const address = `+1555${Math.floor(Math.random() * 9_000_000 + 1_000_000)}`;

  const submit = (
    submission: { action: string; values: Record<string, unknown> },
    at: { threadId?: string; messageId?: string } = {},
  ) =>
    runAsTenant({ spaceId, userId }, () =>
      submitUiAction(prisma, { spaceId, threadId, messageId, userId, submission, ...at }),
    );
  const block = async () => {
    const message = await system.message.findUniqueOrThrow({ where: { id: messageId } });
    return (message.blocks as MessageBlock[])[0] as Extract<MessageBlock, { kind: "ui" }>;
  };

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    system = asSystem(prisma);
    close = async () => {
      try {
        await db.prisma.$disconnect();
      } finally {
        await db.pool.end();
      }
    };
    ({ userId, spaceId, botId, threadId } = await runAsSystem("test fixture", () =>
      provisionMessagingIdentity(prisma, { provider: "sendblue", address }),
    ));
    provisioned = true;
  });

  beforeEach(async () => {
    const { nextMessageSeq } = await system.thread.update({
      where: { id: threadId },
      data: { nextMessageSeq: { increment: 1 } },
      select: { nextMessageSeq: true },
    });
    const blocks: MessageBlock[] = [{ kind: "ui", surface: SURFACE }];
    ({ id: messageId } = await system.message.create({
      data: { threadId, botId, seq: nextMessageSeq - 1, role: "bot", blocks },
    }));
  });

  afterAll(async () => {
    try {
      if (prisma && provisioned) {
        await system.messagingIdentity.deleteMany({ where: { provider: "sendblue", address } });
        await system.organization.deleteMany({ where: { id: spaceId } });
        await system.user.deleteMany({ where: { id: userId } });
      }
    } finally {
      await close?.();
    }
  });

  it("records a once submit on the block, signals the chat and returns the message text", async () => {
    const result = await submit({ action: "book", values: { "/nights": 5 } });
    expect(result.text).toContain("Nights: 5");
    expect(result.seq).toBeTypeOf("number");
    expect((await block()).submitted).toMatchObject({ action: "book", values: { "/nights": 5 } });
    const event = await system.event.findFirstOrThrow({ where: { threadId, seq: result.seq! } });
    expect(event.type).toBe("thread.message.updated");
    expect(JSON.stringify(event.payload)).toContain("submitted");
  });

  it("reopens only the submit it recorded, so a failed send can be sent again", async () => {
    const { submittedAt } = await submit({ action: "book", values: { "/nights": 5 } });
    const reopen = (at: string) =>
      runAsTenant({ spaceId, userId }, () =>
        reopenUiAction(prisma, { spaceId, threadId, messageId, at }),
      );
    expect(await reopen("2000-01-01T00:00:00.000Z")).toBeNull();
    expect(await reopen(submittedAt!)).toBeTypeOf("number");
    expect((await block()).submitted).toBeUndefined();
    await expect(submit({ action: "book", values: { "/nights": 6 } })).resolves.toMatchObject({
      seq: expect.any(Number),
    });
  });

  it("refuses a second submit of the same surface", async () => {
    await submit({ action: "book", values: { "/nights": 5 } });
    await expect(submit({ action: "book", values: { "/nights": 6 } })).rejects.toMatchObject({
      kind: "CONFLICT",
    });
    expect((await block()).submitted?.values).toEqual({ "/nights": 5 });
  });

  it("refuses values the stored surface does not allow and writes nothing", async () => {
    const events = await system.event.count({ where: { threadId } });
    await expect(submit({ action: "book", values: { "/nights": 99 } })).rejects.toMatchObject({
      kind: "BAD_REQUEST",
      code: "ui_invalid_value",
    });
    await expect(submit({ action: "nope", values: {} })).rejects.toBeInstanceOf(UiActionError);
    expect((await block()).submitted).toBeUndefined();
    expect(await system.event.count({ where: { threadId } })).toBe(events);
  });

  it("returns the text of an action that is not once without writing", async () => {
    const events = await system.event.count({ where: { threadId } });
    const result = await submit({ action: "peek", values: { "/nights": 3 } });
    expect(result.seq).toBeNull();
    expect(result.text).toContain("Nights: 3");
    expect((await block()).submitted).toBeUndefined();
    expect(await system.event.count({ where: { threadId } })).toBe(events);
  });

  it("does not find a message of another thread", async () => {
    await expect(
      submit({ action: "book", values: {} }, { threadId: "00000000-0000-4000-8000-000000000000" }),
    ).rejects.toMatchObject({ kind: "NOT_FOUND" });
    expect((await block()).submitted).toBeUndefined();
  });
});
