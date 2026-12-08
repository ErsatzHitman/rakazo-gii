import type {
  AdapterContext,
  DecisionProvider,
  DecisionProviderOptions,
  DecisionResult,
} from "@rakazo/adapter-kit";
import { DecisionProviderError } from "@rakazo/adapter-kit";
import { mapConcurrent } from "@rakazo/core";
import { configuredDecisionModel, passConfidenceFloor } from "../approvals/decision-models.js";
import type { DecisionCalibration } from "../approvals/model-descriptor.js";
import { MAIL_TASK_KIND_QUESTIONS, MAIL_TASK_QUESTIONS } from "./mail-task-check.prompt.js";

export type MailTaskKind = "meeting" | "deadline" | "follow_up" | "other";
export type MailForCheck = {
  id: string;
  from: string;
  subject: string;
  body: string;
  receivedAt: string;
};
/** `tasks` is 0 to 4; `atLeast` marks the answer "four or more". */
export type MailTaskExpectation = { tasks: number; atLeast: boolean; kinds: MailTaskKind[] };
export type MailTaskCheckResult =
  | { status: "checked"; expectation: MailTaskExpectation }
  | { status: "unchecked"; reason: "not_configured" | "failed" | "low_confidence" };
export type MailTaskChecker = {
  provider: DecisionProvider;
  model: string;
  calibration: DecisionCalibration;
};

const CHECK_CONCURRENCY = 4;
const MAX_TASKS = 4;

/** Only a decision model the deployment itself configured; the owner's mail never goes to another. */
export function mailTaskChecker(
  env: NodeJS.ProcessEnv,
  options: Pick<DecisionProviderOptions, "onUsage" | "callObserver">,
): MailTaskChecker | undefined {
  const descriptor = configuredDecisionModel(env);
  const apiKey = descriptor?.deploymentApiKey(env);
  if (!descriptor || !apiKey) return undefined;
  return {
    provider: descriptor.create({
      ...options,
      apiKey,
      ...(descriptor.dataRetentionControl ? { zeroDataRetention: true } : {}),
    }),
    model: descriptor.id,
    calibration: descriptor.calibration,
  };
}

function expectationFrom(result: DecisionResult, floor: number): MailTaskCheckResult {
  const count = result.answers.tasks;
  if (!count || typeof count.confidence !== "number" || count.confidence < floor)
    return { status: "unchecked", reason: "low_confidence" };
  const tasks = Number(count.choice);
  const kinds = MAIL_TASK_KIND_QUESTIONS.filter((kind) => {
    const answer = result.answers[kind];
    return answer?.choice === "yes" && (answer.confidence ?? 0) >= floor;
  });
  return {
    status: "checked",
    expectation: { tasks, atLeast: tasks >= MAX_TASKS, kinds: [...kinds] },
  };
}

/** One independent decision per message; a message the check cannot judge is `unchecked`, never guessed. */
export async function checkMailTasks(
  checker: MailTaskChecker,
  messages: readonly MailForCheck[],
  context: AdapterContext,
): Promise<Map<string, MailTaskCheckResult>> {
  const floor = passConfidenceFloor(checker.calibration);
  const results = await mapConcurrent(messages, CHECK_CONCURRENCY, async (message) => {
    try {
      const result = await checker.provider.decide(
        {
          model: checker.model,
          state: {
            from: message.from,
            subject: message.subject,
            receivedAt: message.receivedAt,
            body: message.body,
          },
          questions: MAIL_TASK_QUESTIONS,
        },
        context,
      );
      return [message.id, expectationFrom(result, floor)] as const;
    } catch (error) {
      if (error instanceof DecisionProviderError || context.signal.aborted)
        return [message.id, { status: "unchecked", reason: "failed" }] as const;
      throw error;
    }
  });
  return new Map<string, MailTaskCheckResult>(results);
}
