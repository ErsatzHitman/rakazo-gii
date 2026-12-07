import { InMemoryRealtimeFanout } from "@rakazo/adapters";
import type { LiveClientEvent } from "@rakazo/contracts";
import { deferred, flush } from "@rakazo/core/test-async";
import type * as Database from "@rakazo/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveBusyError, LiveTicketReusedError } from "./live-errors.js";
import {
  followLiveEvents,
  holdUserSession,
  LiveRegistry,
  parseFanoutMessage,
  publishFanout,
  runHeldSession,
  subscribeFanout,
} from "./live-registry.js";
import type { LiveFanoutMessage, LivePlan } from "./live-seams.js";

const leases = vi.hoisted(() => ({
  held: new Map<string, AbortController>(),
}));

vi.mock("@rakazo/db", async (original) => {
  const db = await original<typeof Database>();
  return {
    ...db,
    /** An in-memory lease: one holder per key, released when the work settles, lost on demand. */
    withLease: async (
      _prisma: unknown,
      key: string,
      options: { signal?: AbortSignal },
      work: (lease: { signal: AbortSignal }) => Promise<unknown>,
    ) => {
      options.signal?.throwIfAborted();
      if (leases.held.has(key)) throw new db.LeaseHeldError(key);
      const lost = new AbortController();
      leases.held.set(key, lost);
      try {
        const running = work({ signal: lost.signal });
        return await Promise.race([
          running,
          new Promise((_resolve, reject) =>
            lost.signal.addEventListener("abort", () => reject(new db.LeaseLostError(key)), {
              once: true,
            }),
          ),
        ]);
      } finally {
        leases.held.delete(key);
      }
    },
  };
});

const prisma = {} as never;
const plan = (sessionId: string, userId = "user-1"): LivePlan => ({
  sessionId,
  callId: `call-${sessionId}`,
  botId: "bot-1",
  threadId: "thread-1",
  userId,
  spaceId: "space-1",
  authSessionId: "auth-1",
  funding: "user",
  transport: "websocket",
  resumed: false,
});
const answer = { transport: "websocket" as const };

beforeEach(() => leases.held.clear());
afterEach(() => vi.useRealTimers());

describe("the live registry", () => {
  it("remembers a ticket for the length of its life and refuses a second use", () => {
    let now = 0;
    const registry = new LiveRegistry(() => now);
    expect(registry.takeTicket("s1")).toBe(true);
    expect(registry.takeTicket("s1")).toBe(false);
    now += 10 * 60_000;
    expect(registry.takeTicket("s2")).toBe(true);
    expect(registry.takeTicket("s1")).toBe(true);
  });

  it("stops listing a session once it unregisters, and only its own entry", () => {
    const registry = new LiveRegistry();
    const first = { plan: plan("s1"), close: vi.fn() };
    const second = { plan: plan("s1"), close: vi.fn() };
    const remove = registry.add(first);
    registry.add(second);
    remove();
    expect(registry.get("s1")).toBe(second);
    expect(registry.all()).toEqual([second]);
  });
});

describe("holding a member's one live call", () => {
  it("asks the call that holds the lease to end, then takes over once it has", async () => {
    vi.useFakeTimers();
    const realtime = new InMemoryRealtimeFanout();
    const control: LiveFanoutMessage[] = [];
    await subscribeFanout(realtime, "user-1", (message) => control.push(message));
    const controller = new AbortController();
    const first = deferred();
    const firstRunning = holdUserSession(
      prisma,
      realtime,
      plan("s1"),
      controller.signal,
      () => first.promise,
    );
    await vi.advanceTimersByTimeAsync(0);
    const second = holdUserSession(
      prisma,
      realtime,
      plan("s2"),
      controller.signal,
      async () => "second",
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(control).toEqual([{ v: 1, type: "end", reason: "superseded", sessionId: "*" }]);
    first.resolve();
    await firstRunning;
    await vi.advanceTimersByTimeAsync(300);
    expect(await second).toBe("second");
  });

  it("aborts the call's signal when its lease is lost", async () => {
    const realtime = new InMemoryRealtimeFanout();
    const seen = deferred<AbortSignal>();
    const running = holdUserSession(
      prisma,
      realtime,
      plan("s1"),
      new AbortController().signal,
      (lease) => {
        seen.resolve(lease.signal);
        return new Promise<void>(() => {});
      },
    );
    const signal = await seen.promise;
    leases.held.get("live-voice:user-1")!.abort();
    await expect(running).rejects.toMatchObject({ name: "LeaseLostError" });
    expect(signal.aborted).toBe(true);
  });

  it("gives each ticket one call: a second redemption is refused whatever the instance", async () => {
    const realtime = new InMemoryRealtimeFanout();
    const release = deferred();
    const first = runHeldSession({
      prisma,
      realtime,
      plan: plan("s1"),
      signal: new AbortController().signal,
      work: async ({ answer: reply }) => {
        reply(answer);
        await release.promise;
      },
    });
    expect(await first.answer).toEqual(answer);
    const second = runHeldSession({
      prisma,
      realtime,
      plan: plan("s1"),
      signal: new AbortController().signal,
      work: async ({ answer: reply }) => reply(answer),
    });
    await expect(second.answer).rejects.toBeInstanceOf(LiveTicketReusedError);
    release.resolve();
    await first.ended;
  });

  it("reports a call still ending as busy when the member's lease never frees", async () => {
    vi.useFakeTimers();
    const realtime = new InMemoryRealtimeFanout();
    const hold = deferred();
    const first = runHeldSession({
      prisma,
      realtime,
      plan: plan("s1"),
      signal: new AbortController().signal,
      work: async ({ answer: reply }) => {
        reply(answer);
        await hold.promise;
      },
    });
    await first.answer;
    const second = runHeldSession({
      prisma,
      realtime,
      plan: plan("s2"),
      signal: new AbortController().signal,
      work: async () => {},
    });
    const outcome = expect(second.answer).rejects.toBeInstanceOf(LiveBusyError);
    await vi.advanceTimersByTimeAsync(20 * 250);
    await outcome;
    hold.resolve();
    await first.ended;
  });

  it("releases both leases when the call ends", async () => {
    const realtime = new InMemoryRealtimeFanout();
    const held = runHeldSession({
      prisma,
      realtime,
      plan: plan("s1"),
      signal: new AbortController().signal,
      work: async ({ answer: reply }) => reply(answer),
    });
    await held.answer;
    await held.ended;
    expect(leases.held.size).toBe(0);
  });
});

describe("live events over the member's topic", () => {
  const event = (text: string): LiveClientEvent => ({
    type: "caption",
    role: "assistant",
    itemId: "item-1",
    text,
    final: false,
  });

  it("ignores catch-up signals and anything that is not a live message", () => {
    expect(parseFanoutMessage("")).toBeUndefined();
    expect(parseFanoutMessage("not json")).toBeUndefined();
    expect(parseFanoutMessage(JSON.stringify({ v: 2 }))).toBeUndefined();
  });

  it("follows one call, ends with its ended event and stops listening", async () => {
    const realtime = new InMemoryRealtimeFanout();
    const unsubscribe = vi.fn(async () => {});
    vi.spyOn(realtime, "subscribe").mockImplementation(async (topic, handler) => {
      const stop = await InMemoryRealtimeFanout.prototype.subscribe.call(realtime, topic, handler);
      return async () => {
        unsubscribe();
        await stop();
      };
    });
    const followed: LiveClientEvent[] = [];
    const done = (async () => {
      for await (const next of followLiveEvents(
        realtime,
        "user-1",
        "s1",
        new AbortController().signal,
      ))
        followed.push(next);
    })();
    await flush();
    const ended = { type: "ended", reason: "hangup" } as LiveClientEvent;
    await publishFanout(realtime, "user-1", {
      v: 1,
      type: "event",
      sessionId: "s2",
      event: event("other"),
    });
    await publishFanout(realtime, "user-1", {
      v: 1,
      type: "event",
      sessionId: "s1",
      event: event("mine"),
    });
    await publishFanout(realtime, "user-1", { v: 1, type: "event", sessionId: "s1", event: ended });
    await done;
    expect(followed).toEqual([event("mine"), ended]);
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("asks the call to repeat its state once it is listening", async () => {
    const realtime = new InMemoryRealtimeFanout();
    const control: LiveFanoutMessage[] = [];
    await subscribeFanout(realtime, "user-1", (message) => control.push(message));
    const controller = new AbortController();
    const done = (async () => {
      for await (const _ of followLiveEvents(realtime, "user-1", "s1", controller.signal));
    })();
    await flush();
    controller.abort();
    await done;
    expect(control).toEqual([{ v: 1, type: "sync", sessionId: "s1" }]);
  });

  it("stops when the caller goes away", async () => {
    const realtime = new InMemoryRealtimeFanout();
    const controller = new AbortController();
    const done = (async () => {
      for await (const _ of followLiveEvents(realtime, "user-1", "s1", controller.signal));
    })();
    await flush();
    controller.abort();
    await done;
  });
});
