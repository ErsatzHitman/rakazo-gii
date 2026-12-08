import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { callMarkerClientNonce, endCall, stashCallTranscript } from "./end-call.js";

const actor: Actor = {
  spaceId: "space-1",
  userId: "user-1",
  email: "user@rakazo.test",
  isDeploymentOwner: true,
};
const target = { botId: "bot-1", threadId: "thread-1" };

const stashNonce = "call:call-1:stash";
const stashed = [{ role: "user" as const, text: "earlier", at: "2030-01-01T00:00:00.000Z" }];
const stashMessage = (nonce = stashNonce) => ({
  id: "stash-1",
  nonce,
  blocks: [{ kind: "voice_call", callId: "call-1", title: "", farewell: "", transcript: stashed }],
});

function fixture(
  options: {
    userSpoke?: boolean;
    duplicateMarker?: boolean;
    stored?: Array<ReturnType<typeof stashMessage>>;
  } = {},
) {
  const { userSpoke = true, duplicateMarker = false, stored = [] } = options;
  const created: Array<{ blocks: unknown; clientNonce?: string }> = [];
  const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
  const tx = {
    $queryRaw: vi.fn(async () => []),
    $executeRaw: vi.fn(async () => 0),
    thread: { update: vi.fn().mockResolvedValue({ nextMessageSeq: 3, nextEventSeq: 5 }) },
    message: {
      findUnique: vi.fn(
        async ({ where }: { where: { threadId_clientNonce: { clientNonce: string } } }) => {
          const found = stored.find((m) => m.nonce === where.threadId_clientNonce.clientNonce);
          return found ? { id: found.id, blocks: found.blocks } : null;
        },
      ),
      update: vi.fn().mockResolvedValue({}),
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

describe("a live call that is resumed", () => {
  const spoken = [{ role: "bot" as const, text: "welcome back", at: "2030-01-01T00:01:00.000Z" }];

  it("keeps the turns of an ended session on a card of its own, with no hang-up", async () => {
    const { deps, tx, created, events, notify, enqueue } = fixture();

    await stashCallTranscript(deps, actor, target, { callId: "call-1", transcript: stashed });

    expect(created).toEqual([
      {
        clientNonce: stashNonce,
        blocks: [expect.objectContaining({ kind: "voice_call", transcript: stashed })],
      },
    ]);
    expect(events.map((event) => event.type)).toEqual(["thread.message.created"]);
    expect(tx.run.create).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith("thread-1", 4);
  });

  it("adds a second session's turns after the first's", async () => {
    const { deps, tx, created } = fixture({ stored: [stashMessage()] });

    await stashCallTranscript(deps, actor, target, { callId: "call-1", transcript: spoken });

    expect(created).toEqual([]);
    const written = tx.message.update.mock.calls[0]?.[0] as {
      data: { blocks: Array<{ transcript: unknown[] }> };
    };
    expect(written.data.blocks[0]?.transcript).toEqual([...stashed, ...spoken]);
  });

  it("keeps nothing for a call that already hung up", async () => {
    const { deps, tx, created } = fixture({
      stored: [stashMessage(callMarkerClientNonce("call-1"))],
    });

    await stashCallTranscript(deps, actor, target, { callId: "call-1", transcript: stashed });

    expect(created).toEqual([]);
    expect(tx.message.update).not.toHaveBeenCalled();
  });

  it("makes the stashed card the marker at the hang-up and files the whole call", async () => {
    const { deps, tx, created, events } = fixture({ stored: [stashMessage()] });

    await expect(
      endCall(deps, actor, target, { callId: "call-1", durationSeconds: 30, transcript: spoken }),
    ).resolves.toEqual({ runId: "run-1" });

    expect(created).toEqual([]);
    const written = tx.message.update.mock.calls[0]?.[0] as {
      where: { id: string };
      data: {
        clientNonce: string;
        blocks: Array<{ durationSeconds: number; transcript: unknown[] }>;
      };
    };
    expect(written.where).toEqual({ id: "stash-1" });
    expect(written.data.clientNonce).toBe(callMarkerClientNonce("call-1"));
    expect(written.data.blocks[0]).toMatchObject({
      durationSeconds: 30,
      transcript: [...stashed, ...spoken],
    });
    expect(events.map((event) => event.type)).toEqual([
      "thread.message.updated",
      "thread.call.ended",
    ]);
    expect(events.at(-1)?.payload).toMatchObject({ messageId: "stash-1" });
  });
});
