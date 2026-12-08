import type { AdapterContext, AgentRunRequest, AgentRuntime } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { checkMailTasks } from "../mail-tasks/mail-task-check.js";
import { MAIL_TASK_QUESTIONS } from "../mail-tasks/mail-task-check.prompt.js";
import { ChatModelDecisionProvider } from "./chat-decision.js";
import { CHAT_MODEL_CALIBRATION } from "./decision-models.js";

const context: AdapterContext = {
  operationId: "op",
  traceId: "trace",
  userId: "user",
  spaceId: "space",
  signal: new AbortController().signal,
};
const mail = {
  id: "a",
  from: "a@example.test",
  subject: "Fake subject",
  body: "Fake body",
  receivedAt: "2026-12-08T07:00:00Z",
};

function providerReplying(text: string) {
  const run = vi.fn(async function* (_request: AgentRunRequest) {
    yield { type: "done" as const, text };
  });
  const provider = new ChatModelDecisionProvider(
    {
      runtime: { run } as unknown as AgentRuntime,
      checker: { provider: "fake-cloud", model: "fake-deployment" },
      runId: "run",
      spaceId: "space",
      userId: "user",
      botId: "bot",
      threadId: "thread",
    },
    CHAT_MODEL_CALIBRATION,
  );
  return { provider, run };
}
const reply = (tasks: string, probability: number) =>
  JSON.stringify({
    answers: {
      tasks: { choice: tasks, probability },
      meeting: { choice: "yes", probability },
      deadline: { choice: "no", probability },
      follow_up: { choice: "no", probability },
    },
  });

describe("ChatModelDecisionProvider", () => {
  it("asks the configured chat model the questions and maps probability to confidence", async () => {
    const { provider, run } = providerReplying(`\`\`\`json\n${reply("2", 0.95)}\n\`\`\``);
    const result = await provider.decide(
      { model: "ignored", state: { subject: "Fake subject" }, questions: MAIL_TASK_QUESTIONS },
      context,
    );
    expect(result.model).toBe("fake-cloud/fake-deployment");
    expect(result.answers.tasks).toEqual({ type: "choice", choice: "2", confidence: 0.9 });
    expect(result.answers.meeting?.choice).toBe("yes");
    const request = run.mock.calls[0]![0];
    expect(request.model).toMatchObject({ provider: "fake-cloud", id: "fake-deployment" });
    expect(request.tools).toEqual([]);
    expect(request.prompt).toContain("Fake subject");
  });

  it.each([
    ["prose", "There are two tasks."],
    ["a choice outside the criteria", reply("7", 0.9)],
  ])("refuses %s", async (_name, text) => {
    const { provider } = providerReplying(text);
    await expect(
      provider.decide({ model: "m", state: {}, questions: MAIL_TASK_QUESTIONS }, context),
    ).rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("leaves a message unchecked when the reply is malformed or unsure", async () => {
    const checked = async (text: string) => {
      const { provider } = providerReplying(text);
      const checker = {
        provider,
        model: "fake-deployment",
        calibration: CHAT_MODEL_CALIBRATION,
      };
      return (await checkMailTasks(checker, [mail], context)).get("a");
    };
    expect(await checked("not json")).toEqual({ status: "unchecked", reason: "failed" });
    expect(await checked(reply("2", 0.7))).toEqual({
      status: "unchecked",
      reason: "low_confidence",
    });
    expect(await checked(reply("2", 0.9))).toMatchObject({ status: "checked" });
  });
});
