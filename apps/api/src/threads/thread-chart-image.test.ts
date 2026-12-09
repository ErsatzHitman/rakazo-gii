import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { appHandler } from "../router-test-support.js";

const PNG_SIGNATURE = "89504e470d0a1a0a";

function fixture() {
  const actor = {
    userId: "user-1",
    spaceId: "space-1",
    email: "fixture@example.test",
    isDeploymentOwner: false,
  } satisfies Actor;
  const blocks = [
    { kind: "text", text: "Here is the chart" },
    {
      kind: "chart",
      name: "sales.png",
      spec: { marks: [{ type: "barY", options: { x: "month", y: "total" } }] },
      data: [
        { month: "Jan", total: 4 },
        { month: "Feb", total: 7 },
      ],
    },
  ];
  const findBot = vi.fn(async ({ where }: { where: { id: string; spaceId: string } }) =>
    where.id === "bot-1" && where.spaceId === actor.spaceId
      ? { id: "bot-1", thread: { id: "thread-1" }, computer: null }
      : null,
  );
  const findMessage = vi.fn(async ({ where }: { where: { id: string; threadId: string } }) =>
    where.id === "message-1" && where.threadId === "thread-1" ? { id: "message-1", blocks } : null,
  );
  const prisma = { bot: { findFirst: findBot }, message: { findFirst: findMessage } };
  const handler = appHandler({
    prisma: prisma as unknown as PrismaClient,
    env: {},
  } as unknown as RouterDeps);
  async function call(input: unknown, requestActor: Actor = actor) {
    const { response } = await handler.handle(
      new Request("http://127.0.0.1/rpc/threads/chartImage", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: input }),
      }),
      { prefix: "/rpc", context: { actor: requestActor } },
    );
    if (!response) throw new Error("no response");
    return { status: response.status, body: await response.json() };
  }
  return { actor, call, findMessage };
}

describe("threads/chartImage", () => {
  it("draws a chart block for a caller who can read the thread", async () => {
    const { call } = fixture();
    const { status, body } = await call({ botId: "bot-1", messageId: "message-1", blockIndex: 1 });
    expect(status).toBe(200);
    expect(Buffer.from(body.json.pngBase64, "base64").subarray(0, 8).toString("hex")).toBe(
      PNG_SIGNATURE,
    );
    expect(body.json.width).toBeGreaterThan(0);
    expect(body.json.height).toBeGreaterThan(0);
  });

  it("refuses a caller outside the thread's space before reading any message", async () => {
    const { actor, call, findMessage } = fixture();
    const { status } = await call(
      { botId: "bot-1", messageId: "message-1", blockIndex: 1 },
      { ...actor, spaceId: "other-space" },
    );
    expect(status).toBe(404);
    expect(findMessage).not.toHaveBeenCalled();
  });

  it.each([
    ["a block that is not a chart", { messageId: "message-1", blockIndex: 0 }],
    ["a message of another thread", { messageId: "message-2", blockIndex: 1 }],
  ])("answers not found for %s", async (_, target) => {
    const { call } = fixture();
    const { status, body } = await call({ botId: "bot-1", ...target });
    expect(status).toBe(404);
    expect(body.json.code).toBe("chart_not_found");
  });
});
