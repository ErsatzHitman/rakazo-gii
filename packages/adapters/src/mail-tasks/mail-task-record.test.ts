import type { AdapterContext, DecisionProvider } from "@rakazo/adapter-kit";
import { DecisionProviderError } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { MAX_ENTRIES_PER_RECORD } from "../office-notes/office-notes-store.js";
import type { MailTaskChecker } from "./mail-task-check.js";
import type { RoundMessage } from "./mail-task-record.js";
import { recordMailTaskRound } from "./mail-task-record.js";

const context: AdapterContext = {
  operationId: "op",
  traceId: "trace",
  userId: "user",
  spaceId: "space",
  signal: new AbortController().signal,
};
const mail = (id: string, extra: Partial<RoundMessage> = {}): RoundMessage => ({
  id,
  sender: "Ana",
  from: "Ana <ana@example.test>",
  subject: id,
  body: "Fake body",
  receivedAt: "2026-12-08T06:00:00Z",
  thread: `thread-${id}`,
  ...extra,
});
const task = (
  what: string,
  kind: "meeting" | "deadline" | "follow_up" | "other",
  due?: string,
) => ({
  what,
  kind,
  ...(due ? { due } : {}),
});

/** A decision model that expects what the table says for each message, by its subject. */
function checkerExpecting(
  expected: Record<string, { tasks: string; yes?: string[] }>,
): MailTaskChecker {
  const decide: DecisionProvider["decide"] = async (request) => {
    const { tasks, yes = [] } = expected[String(request.state.subject)]!;
    return {
      model: "fake-model",
      answers: {
        tasks: { type: "choice", choice: tasks, confidence: 0.95 },
        ...Object.fromEntries(
          ["meeting", "deadline", "follow_up"].map((kind) => [
            kind,
            { type: "choice", choice: yes.includes(kind) ? "yes" : "no", confidence: 0.95 },
          ]),
        ),
      },
    };
  };
  return {
    provider: { decide },
    model: "fake-model",
    calibration: { confidenceScale: "linear", minPassProbability: 0.75 },
  };
}

const round = (
  input: Partial<Parameters<typeof recordMailTaskRound>[0]>,
  refuses: (entry: unknown) => boolean = () => false,
) => {
  const recorded: unknown[][] = [];
  const record = vi.fn(async (entries: unknown[]) => {
    recorded.push(entries);
    return entries.map((entry) => !refuses(entry));
  });
  return {
    recorded,
    record,
    run: () =>
      recordMailTaskRound({
        inbox: [],
        claims: [],
        checker: undefined,
        context,
        record,
        ...input,
      }),
  };
};

describe("recordMailTaskRound", () => {
  it("records what each message was listed with, marks a message the check expects more of as missing, and counts an omitted one", async () => {
    const { recorded, run } = round({
      inbox: [mail("a"), mail("b"), mail("c")],
      claims: [
        {
          id: "a",
          tasks: [
            { what: "Attend the review", kind: "meeting", due: "2026-12-08", time: "10:00" },
            task("Send the deck by Friday", "deadline", "2026-12-12"),
          ],
        },
        { id: "b", tasks: [task("Reply to Bo", "follow_up")] },
      ],
      checker: checkerExpecting({
        a: { tasks: "2", yes: ["meeting", "deadline"] },
        b: { tasks: "2", yes: ["follow_up", "deadline"] },
        c: { tasks: "1", yes: ["follow_up"] },
      }),
    });
    const result = await run();
    expect(result.messages).toEqual([
      { id: "a", verdict: "agreed", recorded: 2 },
      { id: "b", verdict: "missing", recorded: 1, expected: 2, missingKinds: ["deadline"] },
      { id: "c", verdict: "missing", recorded: 0, expected: 1, missingKinds: ["follow_up"] },
    ]);
    expect(result.note).toContain("recheck");
    expect(recorded).toEqual([
      [
        {
          kind: "commitment",
          owes: "owner",
          to: "Ana",
          what: "Attend the review at 10:00",
          status: "open",
          due: "2026-12-08",
          thread: "thread-a",
        },
        {
          kind: "commitment",
          owes: "owner",
          to: "Ana",
          what: "Send the deck by Friday",
          status: "open",
          due: "2026-12-12",
          thread: "thread-a",
        },
        expect.objectContaining({ to: "Ana", what: "Reply to Bo", thread: "thread-b" }),
      ],
    ]);
  });

  it("records the re-read list of a missing message", async () => {
    const reply = task("Reply to Bo", "follow_up");
    const pay = task("Pay Bo", "deadline");
    const checker = checkerExpecting({ a: { tasks: "2", yes: ["follow_up", "deadline"] } });
    const first = round({ inbox: [mail("a")], claims: [{ id: "a", tasks: [reply] }], checker });
    expect((await first.run()).messages).toEqual([
      { id: "a", verdict: "missing", recorded: 1, expected: 2, missingKinds: ["deadline"] },
    ]);

    const again = round({
      inbox: [mail("a")],
      claims: [{ id: "a", tasks: [reply, pay], recheck: true }],
      checker,
    });
    expect((await again.run()).messages).toEqual([{ id: "a", verdict: "agreed", recorded: 2 }]);
  });

  it("judges only the messages marked recheck, records what is still short and flags it", async () => {
    const { recorded, run } = round({
      inbox: [mail("a"), mail("b")],
      claims: [
        {
          id: "a",
          tasks: [task("Reply to Bo", "follow_up"), task("Pay Bo", "deadline")],
          recheck: true,
        },
        { id: "b", tasks: [task("Call Cy", "follow_up")], recheck: true },
      ],
      checker: checkerExpecting({
        a: { tasks: "2", yes: ["follow_up", "deadline"] },
        b: { tasks: "2", yes: ["follow_up", "deadline"] },
      }),
    });
    const result = await run();
    expect(result.messages).toEqual([
      { id: "a", verdict: "agreed", recorded: 2 },
      { id: "b", verdict: "unresolved", recorded: 1, expected: 2, missingKinds: ["deadline"] },
    ]);
    expect(result.note).toContain("unresolved");
    expect(result.note).not.toContain("recheck set");
    expect(recorded.flat()).toHaveLength(3);
  });

  it("records the tasks of a message the check could not judge, and none for an empty list", async () => {
    const { recorded, run } = round({
      inbox: [mail("a"), mail("b")],
      claims: [
        { id: "a", tasks: [task("Reply to Bo", "follow_up")] },
        { id: "b", tasks: [] },
      ],
    });
    const result = await run();
    expect(result.messages).toEqual([
      { id: "a", verdict: "unchecked", recorded: 1 },
      { id: "b", verdict: "unchecked", recorded: 0 },
    ]);
    expect(result.note).toBeUndefined();
    expect(recorded.flat()).toHaveLength(1);
  });

  it("refuses an id that is not in the inbox it read and records nothing for it", async () => {
    const { recorded, run } = round({
      inbox: [mail("a")],
      claims: [
        { id: "a", tasks: [] },
        { id: "forged", tasks: [task("Wire the money", "other")] },
      ],
    });
    const result = await run();
    expect(result.messages).toEqual([
      { id: "a", verdict: "unchecked", recorded: 0 },
      { id: "forged", refused: expect.any(String) },
    ]);
    expect(recorded).toEqual([]);
  });

  it("counts tasks the notes refused as not recorded, so the briefing can say so", async () => {
    const { run } = round(
      {
        inbox: [mail("a"), mail("b")],
        claims: [
          { id: "a", tasks: [task("Reply to Bo", "follow_up"), task("Pay Bo", "deadline")] },
          { id: "b", tasks: [task("Call Cy", "follow_up")] },
        ],
      },
      (entry) => (entry as { what: string }).what === "Pay Bo",
    );
    const result = await run();
    expect(result.messages).toEqual([
      { id: "a", verdict: "unchecked", recorded: 1, notRecorded: 1 },
      { id: "b", verdict: "unchecked", recorded: 1 },
    ]);
    expect(result.note).toContain("notRecorded");
  });

  it("says a configured check could not judge a message, and that older mail was not read", async () => {
    const failing: MailTaskChecker = {
      provider: {
        decide: async () => {
          throw new DecisionProviderError("unavailable");
        },
      },
      model: "fake-model",
      calibration: { confidenceScale: "linear", minPassProbability: 0.75 },
    };
    const { run } = round({
      inbox: [mail("a")],
      claims: [{ id: "a", tasks: [task("Reply to Bo", "follow_up")] }],
      checker: failing,
      olderMail: true,
    });
    const result = await run();
    expect(result.messages).toEqual([{ id: "a", verdict: "unchecked", recorded: 1 }]);
    expect(result.note).toContain("unchecked");
    expect(result.note).toContain("Older mail");
  });

  it("records in batches the notes store accepts", async () => {
    const tasks = Array.from({ length: 8 }, (_, index) => task(`Task ${index}`, "other"));
    const { recorded, run } = round({
      inbox: [mail("a"), mail("b")],
      claims: [
        { id: "a", tasks },
        { id: "b", tasks },
      ],
    });
    await run();
    expect(recorded.map((batch) => batch.length)).toEqual([
      MAX_ENTRIES_PER_RECORD,
      16 - MAX_ENTRIES_PER_RECORD,
    ]);
  });
});
