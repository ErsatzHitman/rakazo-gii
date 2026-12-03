import { lengthRuler } from "@rakazo/core";
import { deferred } from "@rakazo/core/test-async";
import { createLogger, installLogger } from "@rakazo/logging";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { FAKE_THREAD, fakeLogStore } from "./fake-log-store.test-support.js";
import type { CompactRequest, CompactResult } from "./node-compactor.js";
import { mergeCompactionTask, messageCompactionTask } from "./optchat.prompt.js";
import type { SummaryPorts } from "./summarizer.js";
import { runSummaryPass } from "./summarizer.js";

beforeAll(() => {
  installLogger(createLogger({ service: "test", level: "off", sinks: [] }));
});

const FAR = Number.POSITIVE_INFINITY;
const longText = (label: string) => `${label} ${"x".repeat(600)}`;

function summarize(
  log: ReturnType<typeof fakeLogStore>,
  compact: SummaryPorts["compact"],
  limits?: SummaryPorts["limits"],
) {
  return runSummaryPass({ store: log.store, compact, ...(limits ? { limits } : {}) }, FAKE_THREAD, {
    deadline: FAR,
  });
}

describe("runSummaryPass", () => {
  it("builds short messages as their own nodes and joins short pairs, with no model call", async () => {
    const log = fakeLogStore();
    log.addText("first");
    log.addText("second", "bot");
    log.addText("third");
    const compact = vi.fn();

    const result = await summarize(log, compact);

    expect(compact).not.toHaveBeenCalled();
    expect(result).toEqual({ built: 4, failed: 0, complete: true });
    expect(log.content(0, 0)).toBe("user: first");
    expect(log.content(0, 1)).toBe("agent: second");
    expect(log.content(1, 0)).toBe("user: first\nagent: second");
    expect(log.content(1, 1)).toBeUndefined();
    expect(log.state.view?.view.leafCount).toBe(3);
  });

  it("writes a long message with the specification's task, ruler and context", async () => {
    const log = fakeLogStore();
    log.addText("short");
    await summarize(log, undefined);
    log.addText(longText("long"));
    const calls: CompactRequest[] = [];
    const compact = async (request: CompactRequest): Promise<CompactResult> => {
      calls.push(request);
      return { content: "user: long, x repeated", attempts: 2 };
    };

    await summarize(log, compact);

    const source = `user: ${longText("long")}`;
    expect(calls).toHaveLength(1);
    expect(calls[0]?.task).toBe(messageCompactionTask(1, source));
    expect(calls[0]?.task).toContain(`\n${lengthRuler(512)}\n`);
    expect(calls[0]?.chat).toBe("<chat>\n0+1|user: short\n</chat>");
    expect(log.content(0, 1)).toBe("user: long, x repeated");
    expect(log.nodes.get("0:1")?.attempts).toBe(2);
  });

  it("merges two long lines with the merge task, after both are built", async () => {
    const log = fakeLogStore();
    log.addText(longText("a"));
    log.addText(longText("b"));
    const tasks: string[] = [];
    const compact = async (request: CompactRequest): Promise<CompactResult> => {
      tasks.push(request.task);
      return { content: `${"w".repeat(300)} ${request.label}`, attempts: 1 };
    };

    await summarize(log, compact);

    const first = log.content(0, 0) as string;
    const second = log.content(0, 1) as string;
    expect(tasks).toContain(
      mergeCompactionTask({
        first: "0+1",
        second: "1+1",
        firstMessage: 0,
        lastMessage: 1,
        source: `${first}\n${second}`,
      }),
    );
    expect(log.content(1, 0)).toContain("0+2");
  });

  it("starts at most eight model calls at once and a leaf only once fewer than eight before it are unbuilt", async () => {
    const log = fakeLogStore();
    for (let at = 0; at < 12; at += 1) log.addText(longText(`message ${at}`));
    const held: Array<{
      request: CompactRequest;
      done: ReturnType<typeof deferred<CompactResult>>;
    }> = [];
    let active = 0;
    let most = 0;
    const compact = async (request: CompactRequest) => {
      active += 1;
      most = Math.max(most, active);
      const done = deferred<CompactResult>();
      held.push({ request, done });
      try {
        return await done.promise;
      } finally {
        active -= 1;
      }
    };

    const pass = summarize(log, compact);
    await vi.waitFor(() => expect(held).toHaveLength(8));
    expect(held.map(({ request }) => request.label)).toEqual([
      "0+1",
      "1+1",
      "2+1",
      "3+1",
      "4+1",
      "5+1",
      "6+1",
      "7+1",
    ]);

    held[0]?.done.resolve({ content: "user: m0", attempts: 1 });
    await vi.waitFor(() => expect(held).toHaveLength(9));
    expect(held[8]?.request.label).toBe("8+1");

    let settled = false;
    void pass.then(() => {
      settled = true;
    });
    for (let next = 1; !settled; ) {
      const entry = held[next];
      if (entry) {
        entry.done.resolve({ content: `user: m${next}`, attempts: 1 });
        next += 1;
      }
      await vi.waitFor(() => expect(settled || held.length > next).toBe(true));
    }

    expect(await pass).toEqual({ built: 12 + 6 + 3 + 1, failed: 0, complete: true });
    expect(most).toBe(8);
  });

  it("builds only the leaves before leavesBeforeSeq and no merge, and a later pass builds the rest once", async () => {
    const log = fakeLogStore();
    for (const label of ["a", "b", "c"]) log.addText(longText(label));
    const labels: string[] = [];
    const compact = async (request: CompactRequest): Promise<CompactResult> => {
      labels.push(request.label);
      return { content: `${"w".repeat(300)} ${request.label}`, attempts: 1 };
    };

    const bounded = await runSummaryPass({ store: log.store, compact }, FAKE_THREAD, {
      deadline: FAR,
      leavesBeforeSeq: 2,
    });

    expect(labels.sort()).toEqual(["0+1", "1+1"]);
    expect(bounded).toEqual({ built: 2, failed: 0, complete: false });
    expect(log.content(1, 0)).toBeUndefined();
    expect(log.content(0, 2)).toBeUndefined();
    expect(log.state.view?.leavesBuiltThrough).toBe(0);
    expect(log.state.view?.view.leafCount).toBe(3);

    labels.length = 0;
    expect(await summarize(log, compact)).toEqual({ built: 2, failed: 0, complete: true });
    expect(labels.sort()).toEqual(["0+2", "2+1"]);
  });

  it("appends one line per new message and changes no other line", async () => {
    const log = fakeLogStore();
    for (let at = 0; at < 3; at += 1) log.addText(`m${at}`);
    await summarize(log, undefined);
    expect(log.viewLines()).toEqual(["0:0", "0:1", "0:2"]);

    log.addText("m3");
    await summarize(log, undefined);
    expect(log.viewLines()).toEqual(["0:0", "0:1", "0:2", "0:3"]);
  });

  it("shrinks the view to its low mark once it passes its high mark", async () => {
    const log = fakeLogStore();
    for (let at = 0; at < 8; at += 1) log.addText(longText(`m${at}`));
    const compact = async (request: CompactRequest): Promise<CompactResult> => ({
      content: `s${request.label.split("+")[0]}`,
      attempts: 1,
    });

    await summarize(log, compact, { viewHighBytes: 50, viewLowBytes: 30 });

    const view = log.state.view;
    expect(view?.view.leafCount).toBe(8);
    expect(view?.view.lines.length).toBeLessThan(8);
    expect(view?.viewBytes).toBeLessThanOrEqual(30);
    expect(view?.view.shrinking).toBe(false);
    expect(view?.compaction.lines.length).toBeGreaterThan(0);
  });

  it("starts over when another writer saved the view first, without writing a node twice", async () => {
    const log = fakeLogStore();
    log.addText(longText("only"));
    // The first save is the one that gives the new message its line; the second ends the pass.
    log.state.conflictAt = 2;
    const compact = vi.fn(
      async (): Promise<CompactResult> => ({ content: "user: only", attempts: 1 }),
    );

    await summarize(log, compact);

    expect(compact).toHaveBeenCalledTimes(1);
    expect(log.state.view?.version).toBe(2);
    expect(log.state.view?.viewBytes).toBe(Buffer.byteLength("0+1|user: only\n"));
  });

  it("leaves a node unbuilt when its model call fails and builds it in a later pass", async () => {
    const log = fakeLogStore();
    log.addText("short one");
    log.addText(longText("fails"));
    log.addText(longText("throws"));

    const failing = vi.fn(async (request: CompactRequest): Promise<CompactResult | undefined> => {
      if (request.label === "1+1") return undefined;
      throw new Error("provider down");
    });
    const first = await summarize(log, failing);
    expect(first).toEqual({ built: 1, failed: 2, complete: false });
    expect(log.content(0, 0)).toBe("user: short one");
    expect(log.content(0, 1)).toBeUndefined();
    expect(log.content(0, 2)).toBeUndefined();
    expect(failing).toHaveBeenCalledTimes(2);

    const working = async (request: CompactRequest): Promise<CompactResult> => ({
      content: `user: ${request.label}`,
      attempts: 1,
    });
    const second = await summarize(log, working);
    expect(second).toMatchObject({ failed: 0, complete: true });
    expect(log.content(0, 1)).toBe("user: 1+1");
    expect(log.content(0, 2)).toBe("user: 2+1");
  });

  it("builds a specialist's leaf only once its card settles", async () => {
    const log = fakeLogStore();
    const card = (status: string, result?: string) => [
      {
        kind: "subagent",
        agentId: "a",
        name: "Scout",
        task: "t",
        status,
        ...(result ? { result } : {}),
      },
    ];
    log.add("bot", card("running"), "card");
    log.addText("after the card");

    await summarize(log, undefined);
    expect(log.entries).toHaveLength(2);
    expect(log.content(0, 0)).toBeUndefined();
    expect(log.content(0, 1)).toBe("user: after the card");

    const row = log.messages.find((message) => message.id === "card");
    if (row) row.blocks = card("completed", "Found 3");
    await summarize(log, undefined);
    expect(log.content(0, 0)).toBe("work: [Scout] report: Found 3");
    expect(log.content(1, 0)).toBe("work: [Scout] report: Found 3\nuser: after the card");
  });
  it("reports a pass its deadline cut short as incomplete, with work left for a later one", async () => {
    const log = fakeLogStore();
    log.addText("one");
    log.addText("two");

    const cut = await runSummaryPass({ store: log.store, compact: undefined }, FAKE_THREAD, {
      deadline: Date.now() - 1,
    });

    expect(cut).toEqual({ built: 0, failed: 0, complete: false });
    expect(log.state.view?.leavesBuiltThrough).toBe(0);
    expect(await summarize(log, undefined)).toMatchObject({ complete: true });
  });

  it("searches for work from the first leaf not known to be built, and moves that point on only once all that was ready is built", async () => {
    const log = fakeLogStore();
    log.add("bot", [
      { kind: "subagent", agentId: "a", name: "Scout", task: "t", status: "running" },
    ]);
    log.addText("one");
    log.addText("two");
    await summarize(log, undefined);
    // The specialist's leaf is the first one unbuilt, so everything before it is all there is.
    expect(log.state.view?.leavesBuiltThrough).toBe(0);

    const row = log.messages[0];
    if (row)
      row.blocks = [
        {
          kind: "subagent",
          agentId: "a",
          name: "Scout",
          task: "t",
          status: "completed",
          result: "ok",
        },
      ];
    for (let at = 0; at < 3; at += 1) log.addText(`later ${at}`);
    const unbuilt = vi.spyOn(log.store, "unbuiltLeaves");
    const ready = vi.spyOn(log.store, "readyMerges");
    await summarize(log, undefined);

    expect(log.state.view?.leavesBuiltThrough).toBe(6);
    expect(unbuilt.mock.calls[0]?.[0].fromIndex).toBe(0);
    expect(ready.mock.calls.every(([, from]) => from === 0)).toBe(true);

    log.addText("last");
    unbuilt.mockClear();
    ready.mockClear();
    await summarize(log, undefined);
    expect(unbuilt.mock.calls.every(([options]) => (options.fromIndex ?? 0) >= 6)).toBe(true);
    expect(ready.mock.calls.every(([, from]) => from === 6)).toBe(true);
    expect(log.state.view?.leavesBuiltThrough).toBe(7);
  });

  it("keeps the built lines after a specialist's card in the context of a later compaction", async () => {
    const log = fakeLogStore();
    log.addText("before");
    log.add("bot", [
      { kind: "subagent", agentId: "a", name: "Scout", task: "t", status: "running" },
    ]);
    log.addText("after the card");
    await summarize(log, undefined);
    log.addText(longText("long"));
    const calls: CompactRequest[] = [];
    const compact = async (request: CompactRequest): Promise<CompactResult> => {
      calls.push(request);
      return { content: "user: long", attempts: 1 };
    };

    await summarize(log, compact);

    expect(calls[0]?.chat).toBe("<chat>\n0+1|user: before\n2+1|user: after the card\n</chat>");
  });
});
