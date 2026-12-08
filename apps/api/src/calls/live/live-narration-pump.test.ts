import type { Actor, MessageBlock, ThreadSnapshot } from "@rakazo/contracts";
import type { LiveThreadState } from "@rakazo/core";
import { deferred } from "@rakazo/core/test-async";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../../router.js";
import type { BotThreadTarget } from "./live-delegate-router.js";
import { NarrationPump } from "./live-narration-pump.js";

const actor: Actor = {
  spaceId: "space-1",
  userId: "user-1",
  email: "user@rakazo.test",
  isDeploymentOwner: true,
};
const target = { kind: "bot", botId: "bot-1", threadId: "thread-1", bot: {} } as BotThreadTarget;

type FeedEvent = { type: string; seq: number; runId?: string; payload?: Record<string, unknown> };

const callTurn = {
  id: "user-1",
  seq: 1,
  role: "user",
  runId: "run-1",
  callId: "call-1",
  blocks: [{ kind: "text", text: "look into pricing" }],
};

function snapshotOf(
  status: string,
  messages: Array<Record<string, unknown>> = [],
  cursor = 5,
): ThreadSnapshot {
  return {
    threadId: "thread-1",
    cursor,
    olderCursor: null,
    messages: [callTurn, ...messages],
    run: { id: "run-1", status },
  } as unknown as ThreadSnapshot;
}

const botMessage = (blocks: MessageBlock[]): FeedEvent => ({
  type: "thread.message.created",
  seq: 6,
  runId: "run-1",
  payload: { messageId: "bot-1", seq: 3, role: "bot", blocks },
});
const completed: FeedEvent = { type: "run.completed", seq: 7, runId: "run-1" };

/** The thread's event stream, which a test feeds and can break. */
function createFeed() {
  const queue: Array<FeedEvent | Error> = [];
  let gate = deferred<void>();
  const follow = vi.fn(async function* (_threadId: string, _cursor: number, signal: AbortSignal) {
    const stop = () => gate.resolve();
    signal.addEventListener("abort", stop, { once: true });
    while (!signal.aborted) {
      const item = queue.shift();
      if (item === undefined) {
        await gate.promise;
        gate = deferred<void>();
        continue;
      }
      if (item instanceof Error) throw item;
      yield item;
    }
  });
  return {
    follow,
    push(...items: Array<FeedEvent | Error>) {
      queue.push(...items);
      gate.resolve();
    },
  };
}

function setup(initial: ThreadSnapshot = snapshotOf("running")) {
  const feed = createFeed();
  const abort = new AbortController();
  const send = vi.fn(async (_command: unknown) => undefined);
  const states: LiveThreadState[] = [];
  const onInjected = vi.fn();
  const onFarewell = vi.fn();
  const pump = new NarrationPump({
    deps: { events: { follow: feed.follow } } as unknown as RouterDeps,
    actor,
    target,
    callId: "call-1",
    session: { send },
    signal: abort.signal,
    onInjected,
    onFarewell,
    onState: (state) => states.push(state),
    snapshot: vi.fn(async () => initial),
  });
  const done = pump.run();
  const settled = done.then(
    () => undefined,
    (error: unknown) => error,
  );
  const spoken = () =>
    send.mock.calls.flatMap(([command]: unknown[]) =>
      (command as { type: string }).type === "task.say"
        ? [command as { kind: string; text: string }]
        : [],
    );
  const progressed = () =>
    send.mock.calls.filter(
      ([command]: unknown[]) => (command as { type: string }).type === "task.progress",
    );
  const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  return {
    pump,
    feed,
    abort,
    send,
    states,
    onInjected,
    onFarewell,
    settled,
    spoken,
    progressed,
    tick,
  };
}

describe("NarrationPump", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("narrates a result once and ends quietly when the call does", async () => {
    const { feed, abort, settled, spoken, progressed, onInjected, tick } = setup();
    await tick();

    feed.push(botMessage([{ kind: "text", text: "Pricing starts at ten dollars." }]), completed);
    await tick();

    expect(spoken()).toEqual([
      { type: "task.say", kind: "result", text: "Pricing starts at ten dollars." },
    ]);
    expect(progressed().map(([command]) => command)).toEqual([
      { type: "task.progress", text: "Pricing starts at ten dollars." },
    ]);
    expect(onInjected).toHaveBeenCalledTimes(2);

    await tick(60_000);
    expect(spoken()).toHaveLength(1);

    abort.abort();
    await tick();
    await expect(settled).resolves.toBeUndefined();
  });

  it("waits for a gap in the talk before saying a result", async () => {
    const { pump, feed, spoken, tick } = setup();
    await tick();
    pump.setSpeech({ user: false, assistant: true });

    feed.push(botMessage([{ kind: "text", text: "All done." }]), completed);
    await tick(1000);
    expect(spoken()).toEqual([]);

    pump.setSpeech({ user: false, assistant: false });
    await tick();
    expect(spoken()).toHaveLength(1);
  });

  it("speaks a status line only after the first wait, and no more than its allowance", async () => {
    const { pump, feed, spoken, progressed, tick } = setup();
    await tick();
    pump.noteDelegateAck();

    feed.push({
      type: "thread.progress",
      seq: 6,
      runId: "run-1",
      payload: { text: "Reading the pricing page" },
    });
    await tick(1000);
    expect(progressed()).toHaveLength(1);
    expect(spoken()).toEqual([]);

    await tick(8000);
    expect(spoken()).toEqual([
      expect.objectContaining({ kind: "status", text: expect.stringContaining("pricing page") }),
    ]);

    feed.push({
      type: "thread.progress",
      seq: 7,
      runId: "run-1",
      payload: { text: "Comparing the plans" },
    });
    await tick(5000);
    expect(spoken()).toHaveLength(1);
    await tick(10_000);
    expect(spoken()).toHaveLength(2);
  });

  it.each([
    ["a question", [{ kind: "ask", text: "Which city?", status: "pending" }], "ask"],
    [
      "an approval",
      [
        {
          kind: "ask",
          text: "Send the email?",
          status: "pending",
          approvalEffectId: "effect-1",
          actions: [
            { id: "allow", label: "Allow" },
            { id: "deny", label: "Deny" },
          ],
        },
      ],
      "screen",
    ],
  ])("tells the model about %s as %s", async (_name, blocks, kind) => {
    const { feed, spoken, tick } = setup();
    await tick();

    feed.push(botMessage(blocks as MessageBlock[]), {
      type: "run.waiting_input",
      seq: 7,
      runId: "run-1",
    });
    await tick();

    expect(spoken()).toEqual([expect.objectContaining({ kind })]);
  });

  it("reports what the thread asks of the call, and says only that it needs the screen while a code is asked for", async () => {
    const secret = {
      id: "bot-0",
      seq: 2,
      role: "bot",
      runId: "run-1",
      blocks: [{ kind: "ask", text: "Enter the code 424242", input: "secret", status: "pending" }],
    };
    const { feed, send, states, spoken, tick } = setup(snapshotOf("waiting_input", [secret]));
    await tick();
    expect(states.at(-1)).toMatchObject({ secretPending: true });

    feed.push(
      botMessage([{ kind: "text", text: "Finished." }]),
      { type: "thread.progress", seq: 8, runId: "run-1", payload: { text: "working" } },
      completed,
    );
    await tick(60_000);

    expect(spoken()).toEqual([
      { type: "task.say", kind: "screen", text: expect.stringContaining("needs you on screen") },
    ]);
    expect(JSON.stringify(send.mock.calls)).not.toMatch(/424242|Finished|working/);
  });

  it("says the farewell of a hang-up from this call, then lets the call close", async () => {
    const { feed, spoken, onFarewell, tick } = setup();
    await tick();

    feed.push({
      type: "thread.call.ended",
      seq: 6,
      runId: "run-1",
      payload: { callId: "call-1", farewell: "Booked, talk soon!" },
    });
    await tick();

    expect(spoken()).toEqual([{ type: "task.say", kind: "result", text: "Booked, talk soon!" }]);
    expect(onFarewell).toHaveBeenCalledOnce();
  });

  it("ignores the hang-up of another call", async () => {
    const { feed, spoken, onFarewell, tick } = setup();
    await tick();

    feed.push({
      type: "thread.call.ended",
      seq: 6,
      runId: "run-1",
      payload: { callId: "call-2", farewell: "Bye!" },
    });
    await tick();

    expect(spoken()).toEqual([]);
    expect(onFarewell).not.toHaveBeenCalled();
  });

  it("goes on from its cursor when the stream drops after delivering, without repeating", async () => {
    const { feed, spoken, tick } = setup();
    await tick();

    feed.push(
      botMessage([{ kind: "text", text: "Here is the result." }]),
      new Error("connection lost"),
    );
    await tick();
    await tick(250);
    feed.push(completed);
    await tick();

    expect(feed.follow).toHaveBeenCalledTimes(2);
    expect(feed.follow.mock.calls[0]?.[1]).toBe(5);
    expect(feed.follow.mock.calls[1]?.[1]).toBe(6);
    expect(spoken()).toHaveLength(1);
  });

  it("gives up after three failures in a row with nothing handled", async () => {
    const { feed, settled, tick } = setup();
    await tick();

    feed.push(new Error("down"), new Error("down"), new Error("down"));
    await tick(250);
    await tick(1000);

    await expect(settled).resolves.toEqual(expect.objectContaining({ message: "down" }));
    expect(feed.follow).toHaveBeenCalledTimes(3);
  });
});
