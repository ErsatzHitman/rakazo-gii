import type { AgentRunRequest, AgentRuntime, AgentRuntimeEvent } from "@rakazo/adapter-kit";
import { cutAtLimit, utf8Bytes } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { createLogger, installLogger } from "@rakazo/logging";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { FAKE_THREAD } from "./fake-log-store.test-support.js";
import { createNodeCompactor } from "./node-compactor.js";
import { OPTCHAT_COMPACTION_INSTRUCTIONS, tooLongMessage } from "./optchat.prompt.js";

beforeAll(() => {
  installLogger(createLogger({ service: "test", level: "off", sinks: [] }));
});

const fits = "user: asked for the Q3 numbers";
const tooLong = (extra: number) => `user: ${"w".repeat(512 + extra)}`;

/** Answers each call with the next reply, and keeps the requests it was sent. */
function runtimeReplying(replies: Array<string | AgentRuntimeEvent[]>) {
  const requests: AgentRunRequest[] = [];
  const run = vi.fn(async function* (request: AgentRunRequest): AsyncGenerator<AgentRuntimeEvent> {
    // The runtime reads the request as it is sent; later calls may extend the same lists.
    requests.push({ ...request, history: [...request.history] });
    const reply = replies.shift() ?? "";
    if (typeof reply !== "string") {
      yield* reply;
      return;
    }
    yield { type: "done", text: reply };
  });
  const runtime = {
    describe: () => ({ capabilities: { compaction: true } }),
    run,
    abort: async () => undefined,
  } as unknown as AgentRuntime;
  return { runtime, requests };
}

function compactorFor(runtime: AgentRuntime) {
  return createNodeCompactor({
    prisma: {} as PrismaClient,
    runtime,
    thread: FAKE_THREAD,
    userId: "user-2",
    model: { provider: "fixture", id: "small" },
  });
}

const request = () => ({
  label: "0+1",
  chat: "<chat>\n</chat>",
  task: "Compaction: compress message 0",
  signal: new AbortController().signal,
});

describe("createNodeCompactor", () => {
  it("asks once with the constant instructions, the chat view and the task, and no tools", async () => {
    const { runtime, requests } = runtimeReplying([fits]);

    const result = await compactorFor(runtime)(request());

    expect(result).toEqual({ content: fits, attempts: 1 });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      botId: FAKE_THREAD.botId,
      threadId: FAKE_THREAD.id,
      usageOperationKind: "compaction",
      instructions: OPTCHAT_COMPACTION_INSTRUCTIONS,
      history: [{ role: "user", content: "<chat>\n</chat>" }],
      prompt: "Compaction: compress message 0",
      tools: [],
    });
  });

  it("answers an over-long line in the same conversation with its first 512 bytes", async () => {
    const first = tooLong(40);
    const second = tooLong(5);
    const { runtime, requests } = runtimeReplying([first, second, fits]);

    const result = await compactorFor(runtime)(request());

    expect(result).toEqual({ content: fits, attempts: 3 });
    expect(requests[1]?.prompt).toBe(tooLongMessage(utf8Bytes(first), cutAtLimit(first)));
    expect(requests[1]?.prompt).toContain(`${cutAtLimit(first)}| ← LIMIT`);
    expect(requests[1]?.history).toEqual([
      { role: "user", content: "<chat>\n</chat>" },
      { role: "user", content: "Compaction: compress message 0" },
      { role: "assistant", content: first },
    ]);
    expect(requests[2]?.history.at(-1)).toEqual({ role: "assistant", content: second });
    expect(requests[2]?.prompt).toBe(tooLongMessage(utf8Bytes(second), cutAtLimit(second)));
  });

  it("stops after five replies and keeps the shortest", async () => {
    const replies = [tooLong(30), tooLong(12), tooLong(20), tooLong(7), tooLong(9)];
    const { runtime, requests } = runtimeReplying([...replies, fits]);

    const result = await compactorFor(runtime)(request());

    expect(requests).toHaveLength(5);
    expect(result).toEqual({ content: replies[3], attempts: 5 });
  });

  it("gives up on a call that reports a failure or answers nothing", async () => {
    const failed = runtimeReplying([[{ type: "done", text: "I hit a problem: no key" }]]);
    expect(await compactorFor(failed.runtime)(request())).toBeUndefined();

    const empty = runtimeReplying([""]);
    expect(await compactorFor(empty.runtime)(request())).toBeUndefined();

    const later = runtimeReplying([tooLong(5), ""]);
    expect(await compactorFor(later.runtime)(request())).toBeUndefined();
  });
});
