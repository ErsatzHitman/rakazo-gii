import { describe, expect, it } from "vitest";
import { FAKE_THREAD, fakeLogStore } from "./fake-log-store.test-support.js";
import { leavesPendingBefore } from "./log-boundary.js";
import { runSummaryPass } from "./summarizer.js";

const pass = (log: ReturnType<typeof fakeLogStore>) =>
  runSummaryPass({ store: log.store, compact: undefined }, FAKE_THREAD, {
    deadline: Number.POSITIVE_INFINITY,
  });

describe("leavesPendingBefore", () => {
  it("waits for messages not yet in the log and for leaves not yet built, up to the boundary", async () => {
    const log = fakeLogStore();
    log.addText("one");
    log.addText("two");
    log.addText("three");

    expect(await leavesPendingBefore(log.store, 2)).toBe(true);
    await pass(log);
    expect(await leavesPendingBefore(log.store, 3)).toBe(false);

    log.addText("four");
    expect(await leavesPendingBefore(log.store, 3)).toBe(false);
    expect(await leavesPendingBefore(log.store, 4)).toBe(true);
  });

  it("does not wait for a specialist still working, nor for what comes after the boundary", async () => {
    const log = fakeLogStore();
    log.add("bot", [
      { kind: "subagent", agentId: "a", name: "Scout", task: "t", status: "running" },
    ]);
    log.addText("after");
    await pass(log);

    expect(await leavesPendingBefore(log.store, 1)).toBe(false);
    expect(await leavesPendingBefore(log.store, 2)).toBe(false);
  });

  it("does not wait for a node a failed model call left unbuilt after the boundary", async () => {
    const log = fakeLogStore();
    log.addText("short");
    log.addText(`long ${"x".repeat(600)}`);
    await pass(log);

    expect(await leavesPendingBefore(log.store, 1)).toBe(false);
    expect(await leavesPendingBefore(log.store, 2)).toBe(true);
  });
});
