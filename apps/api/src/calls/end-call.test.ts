import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { callMarkerClientNonce, endCall } from "./end-call.js";

const actor: Actor = {
  spaceId: "space-1",
  userId: "user-1",
  email: "user@rakazo.test",
  isDeploymentOwner: true,
};
const target = { botId: "bot-1", threadId: "thread-1" };

function fixture(options: { userSpoke?: boolean; duplicateMarker?: boolean } = {}) {
  const { userSpoke = true, duplicateMarker = false } = options;
  const created: Array<{ blocks: unknown; clientNonce?: string }> = [];
  const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
  const tx = {
    $queryRaw: vi.fn(async () => []),
    $executeRaw: vi.fn(async () => 0),
    thread: { update: vi.fn().mockResolvedValue({ nextMessageSeq: 3, nextEventSeq: 5 }) },
    message: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(userSpoke ? { id: "utterance-1" } : null),
      create: vi.fn(async ({ data }: { data: { blocks: unknown; clientNonce?: string } }) => {
        if (duplicateMarker) throw Object.assign(new Error("unique"), { code: "P2002" });
        created.push({ blocks: data.blocks, clientNonce: data.clientNonce });
        return { id: "message-1" };
      }),
    },
    event: {
      create: vi.fn(
        async ({ data }: { data: { type: string; payload: Record<string, unknown> } }) => {
          events.push({ type: data.type, payload: data.payload });
          return { seq: 4, threadId: "thread-1" };
        },
      ),
    },
    task: { create: vi.fn().mockResolvedValue({ id: "task-1" }) },
    run: {
      create: vi.fn().mockResolvedValue({ id: "run-1" }),
      findUnique: vi.fn().mockResolvedValue({ status: "queued", startedAt: null }),
    },
  };
  const prisma = {
    message: { findUnique: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn(async (run: (client: typeof tx) => unknown) => run(tx)),
  } as unknown as PrismaClient;
  const enqueue = vi.fn().mockResolvedValue(undefined);
  const notify = vi.fn().mockResolvedValue(undefined);
  const deps = { prisma, events: { notify }, jobs: { enqueue } } as unknown as RouterDeps;
  return { deps, tx, created, events, enqueue, notify };
}

describe("endCall", () => {
  it("files the marker with the transcript, queues the call_end run and says who ended it", async () => {
    const { deps, tx, created, events, enqueue, notify } = fixture();
    const transcript = [
      { role: "user" as const, text: "hello", at: "2030-01-01T00:00:00.000Z" },
      { role: "bot" as const, text: "hi there", at: "2030-01-01T00:00:01.000Z" },
    ];

    await expect(
      endCall(deps, actor, target, { callId: "call-1", durationSeconds: 12, transcript }),
    ).resolves.toEqual({ runId: "run-1" });

    expect(created).toEqual([
      {
        clientNonce: callMarkerClientNonce("call-1"),
        blocks: [
          {
            kind: "voice_call",
            callId: "call-1",
            title: "",
            farewell: "",
            durationSeconds: 12,
            transcript,
          },
        ],
      },
    ]);
    expect(events.map((event) => event.type)).toEqual([
      "thread.message.created",
      "thread.call.ended",
    ]);
    expect(String(tx.run.create.mock.calls[0]?.[0]?.data?.clientNonce)).toMatch(/^call:call-1:/);
    expect(tx.run.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ trigger: "call_end" }) }),
    );
    expect(notify).toHaveBeenCalledWith("thread-1", 4);
    expect(enqueue).toHaveBeenCalledOnce();
  });

  it.each([
    ["the call produced no user message", { userSpoke: false }],
    ["another hang-up already filed the marker", { duplicateMarker: true }],
  ])("reports no run when %s", async (_name, options) => {
    const { deps, created, tx, enqueue } = fixture(options);

    await expect(endCall(deps, actor, target, { callId: "call-1" })).resolves.toEqual({});

    expect(created).toEqual([]);
    expect(tx.run.create).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });
});
