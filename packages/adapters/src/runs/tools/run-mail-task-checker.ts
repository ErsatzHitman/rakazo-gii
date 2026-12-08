import { namedAutoReviewChecker } from "../../approvals/auto-review.js";
import { autoReviewFailureCode } from "../../approvals/auto-review-failures.js";
import { ChatModelDecisionProvider } from "../../approvals/chat-decision.js";
import { CHAT_MODEL_CALIBRATION } from "../../approvals/decision-models.js";
import type { MailTaskChecker } from "../../mail-tasks/mail-task-check.js";
import { withoutDeclinedModels } from "../../models/model-ai-recipient.js";
import { effectiveModelRole } from "../../models/model-roles.js";
import type { RunContext } from "../assembly/run-context.js";
import { resolveChecker } from "../turn/run-auto-review.js";

/** One message is judged per call, so a slow model delays only its own message. */
const CHECK_CALL_TIMEOUT_MS = 30_000;

/**
 * The model that independently reads the owner's mail: the approval model, which the member or the
 * deployment chooses in settings, so the text goes only where someone already pointed a checker.
 * A deployment's own fallbacks, such as the included decision model, are left out, since nobody
 * chose them for this. With no usable model the mail is not checked.
 */
export async function mailTaskChecker(
  ctx: RunContext,
  operationId: string,
): Promise<MailTaskChecker | undefined> {
  const { deps, run, runId, bot, thread } = ctx;
  const scope = { userId: run.userId, spaceId: run.spaceId };
  const role = await effectiveModelRole(deps.prisma, scope, "approval", {
    includedApproval: false,
  });
  // A deployment that never named an approval model only falls back to what it runs for chat.
  if (role.primarySource === "deployment" && !namedAutoReviewChecker()) return undefined;
  const [choice] = await withoutDeclinedModels(deps, scope, role.primary ? [role.primary] : []);
  if (!choice) return undefined;
  const checker = {
    provider: choice.provider,
    model: choice.modelId,
    thinkingLevel: choice.thinkingLevel,
    credentialId: choice.credentialId,
    creditOfferingId: choice.creditOfferingId,
  };
  try {
    const resolved = await resolveChecker(
      deps,
      { runId, ...scope, botId: bot.id, threadId: thread.id, operationId },
      {
        memberChecker: role.primarySource === "member",
        registerSecrets: (values) => ctx.secrets.push(...values),
        zeroDataRetention: true,
      },
      checker,
    );
    if (resolved.protocol === "verifier") return undefined;
    if (resolved.protocol === "decisions")
      return {
        provider: resolved.provider,
        model: checker.model,
        calibration: resolved.descriptor.calibration,
      };
    return {
      provider: new ChatModelDecisionProvider(
        { ...resolved.llm, timeoutMs: CHECK_CALL_TIMEOUT_MS },
        CHAT_MODEL_CALIBRATION,
      ),
      model: checker.model,
      calibration: CHAT_MODEL_CALIBRATION,
    };
  } catch (error) {
    if (autoReviewFailureCode(error) === "unexpected") throw error;
    return undefined;
  }
}
