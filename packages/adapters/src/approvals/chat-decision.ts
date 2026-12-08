import type {
  AdapterContext,
  DecisionProvider,
  DecisionRequest,
  DecisionResult,
} from "@rakazo/adapter-kit";
import { DecisionProviderError } from "@rakazo/adapter-kit";
import { z } from "zod";
import { parseModelJson } from "../models/model-json.js";
import type { LlmAutoReviewOptions } from "./auto-review.js";
import { autoReviewTimeoutMs, runJudgeModel } from "./auto-review.js";
import { CHAT_DECISION_INSTRUCTIONS, renderChatDecisionPrompt } from "./chat-decision.prompt.js";
import { confidenceFromProbability } from "./decision-models.js";
import type { DecisionCalibration } from "./model-descriptor.js";

function replySchema(questions: DecisionRequest["questions"]) {
  const answers = Object.entries(questions).map(([key, question]) => {
    const choices = Object.keys(question.criteria) as [string, ...string[]];
    return [
      key,
      z.object({
        choice: z.preprocess(
          (value) => (typeof value === "number" ? String(value) : value),
          z.enum(choices),
        ),
        probability: z.number().min(0).max(1),
      }),
    ] as const;
  });
  return z.object({ answers: z.object(Object.fromEntries(answers)) });
}

/**
 * The decision protocol over any chat model: the same typed questions, answered as JSON with the
 * probability of each choice, so a model without a decisions API can serve as the independent check.
 */
export class ChatModelDecisionProvider implements DecisionProvider {
  constructor(
    private readonly options: LlmAutoReviewOptions,
    private readonly calibration: DecisionCalibration,
  ) {}

  async decide(request: DecisionRequest, context: AdapterContext): Promise<DecisionResult> {
    context.signal.throwIfAborted();
    const reply = await runJudgeModel({
      ...this.options,
      prompt: renderChatDecisionPrompt(request),
      instructions: CHAT_DECISION_INSTRUCTIONS,
      purpose: "decision",
      signal: context.signal,
      timeoutSignal: AbortSignal.timeout(this.options.timeoutMs ?? autoReviewTimeoutMs()),
    });
    if ("failure" in reply)
      throw new DecisionProviderError(
        reply.failure === "no_reply" ? "invalid_response" : "unavailable",
      );
    const parsed = parseModelJson(reply.text, replySchema(request.questions));
    if (!parsed) throw new DecisionProviderError("invalid_response");
    return {
      model: `${this.options.checker.provider}/${this.options.checker.model}`,
      answers: Object.fromEntries(
        Object.entries(parsed.answers).map(([key, answer]) => [
          key,
          {
            type: "choice" as const,
            choice: answer.choice,
            confidence: confidenceFromProbability(this.calibration, answer.probability),
          },
        ]),
      ),
    };
  }
}
