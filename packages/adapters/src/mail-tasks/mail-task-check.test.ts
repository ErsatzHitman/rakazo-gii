import type { AdapterContext, DecisionProvider, DecisionRequest } from "@rakazo/adapter-kit";
import { DecisionProviderError } from "@rakazo/adapter-kit";
import { deferred, flush } from "@rakazo/core/test-async";
import { describe, expect, it, vi } from "vitest";
import type { MailForCheck, MailTaskChecker } from "./mail-task-check.js";
import { checkMailTasks, mailTaskChecker } from "./mail-task-check.js";

const context: AdapterContext = {
  operationId: "op",
  traceId: "trace",
  userId: "user",
  spaceId: "space",
  signal: new AbortController().signal,
};
const calibration = { confidenceScale: "linear", minPassProbability: 0.75 } as const;
const mail = (id: string): MailForCheck => ({
  id,
  from: "a@example.test",
  subject: `Subject ${id}`,
  body: "Fake body",
  receivedAt: "2026-12-08T07:00:00Z",
});
const answers = (
  tasks: string,
  tasksConfidence: number,
  yes: string[] = [],
  yesConfidence = 0.9,
) => ({
  model: "fake-model",
  answers: {
    tasks: { type: "choice" as const, choice: tasks, confidence: tasksConfidence },
    ...Object.fromEntries(
      ["meeting", "deadline", "follow_up"].map((kind) => [
        kind,
        {
          type: "choice" as const,
          choice: yes.includes(kind) ? "yes" : "no",
          confidence: yesConfidence,
        },
      ]),
    ),
  },
});
const checkerFor = (decide: DecisionProvider["decide"]): MailTaskChecker => ({
  provider: { decide },
  model: "fake-model",
  calibration,
});

describe("checkMailTasks", () => {
  it("asks one question set per message and reads the answers", async () => {
    const decide = vi
      .fn<DecisionProvider["decide"]>()
      .mockResolvedValue(answers("3", 0.9, ["meeting", "deadline"]));
    const result = await checkMailTasks(checkerFor(decide), [mail("a"), mail("b")], context);
    expect(decide).toHaveBeenCalledTimes(2);
    const request: DecisionRequest = decide.mock.calls[0]![0];
    expect(request.model).toBe("fake-model");
    expect(request.state).toEqual({
      from: "a@example.test",
      subject: "Subject a",
      receivedAt: "2026-12-08T07:00:00Z",
      body: "Fake body",
    });
    expect(Object.keys(request.questions)).toEqual(["tasks", "meeting", "deadline", "follow_up"]);
    expect(Object.keys(request.questions.tasks!.criteria)).toEqual(["0", "1", "2", "3", "4"]);
    expect(Object.keys(request.questions.meeting!.criteria)).toEqual(["yes", "no"]);
    expect(result.get("b")).toEqual({
      status: "checked",
      expectation: { tasks: 3, atLeast: false, kinds: ["meeting", "deadline"] },
    });
  });

  it("reads four as four or more and drops an unsure kind", async () => {
    const decide = vi
      .fn<DecisionProvider["decide"]>()
      .mockResolvedValue(answers("4", 0.9, ["meeting"], 0.1));
    expect((await checkMailTasks(checkerFor(decide), [mail("a")], context)).get("a")).toEqual({
      status: "checked",
      expectation: { tasks: 4, atLeast: true, kinds: [] },
    });
  });

  it("leaves a message unchecked when the count is below the confidence floor", async () => {
    const decide = vi.fn<DecisionProvider["decide"]>().mockResolvedValue(answers("2", 0.2));
    expect((await checkMailTasks(checkerFor(decide), [mail("a")], context)).get("a")).toEqual({
      status: "unchecked",
      reason: "low_confidence",
    });
  });

  it("leaves only the failing message unchecked", async () => {
    const decide = vi.fn<DecisionProvider["decide"]>().mockImplementation(async (request) => {
      if (request.state.subject === "Subject bad") throw new DecisionProviderError("busy");
      return answers("1", 0.9);
    });
    const result = await checkMailTasks(checkerFor(decide), [mail("bad"), mail("ok")], context);
    expect(result.get("bad")).toEqual({ status: "unchecked", reason: "failed" });
    expect(result.get("ok")?.status).toBe("checked");
  });

  it("runs at most four checks at once", async () => {
    const gates = Array.from({ length: 6 }, () => deferred<void>());
    let started = 0;
    const decide = vi.fn<DecisionProvider["decide"]>().mockImplementation(async () => {
      await gates[started++]!.promise;
      return answers("0", 0.9);
    });
    const done = checkMailTasks(
      checkerFor(decide),
      ["1", "2", "3", "4", "5", "6"].map(mail),
      context,
    );
    await flush();
    expect(decide).toHaveBeenCalledTimes(4);
    for (const gate of gates) gate.resolve();
    expect((await done).size).toBe(6);
  });
});

describe("mailTaskChecker", () => {
  it("is absent without a configured decision key", () => {
    expect(mailTaskChecker({}, {})).toBeUndefined();
  });

  it.each([
    ["TYPESAFE_API_KEY", "jev-1.14"],
    ["OPENROUTER_API_KEY", "typesafe/jev-1.14"],
  ])("is built from %s", (variable, model) => {
    const checker = mailTaskChecker({ [variable]: "fake-key" }, {});
    expect(checker?.model).toBe(model);
    expect(checker?.calibration).toEqual(calibration);
  });
});
