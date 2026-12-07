import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { IsolationError, requireMembership, runAsSystem } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { aiConsentStatus } from "../../account/ai-consent.js";
import type { RouterDeps } from "../../router.js";
import {
  deploymentLiveRecipient,
  requireLiveVoiceConsent,
} from "../../voice/deployment-consent.js";
import { LiveConsentRequiredError } from "./live-errors.js";
import type { LivePlan } from "./live-seams.js";
import { chooseLive } from "./live-target.js";

/**
 * Throws LiveConsentRequiredError unless the member approved sending live voice to the provider
 * that would receive it. A member's own connection is judged by the same status the apps show;
 * the deployment's by its own live recipient, which a member's connection never stands in for.
 */
export async function requireLiveConsent(
  deps: RouterDeps,
  actor: Actor,
  funding: LivePlan["funding"],
): Promise<void> {
  if (funding === "deployment") {
    const live = deps.env.deploymentVoice?.live;
    if (!live) throw new LiveConsentRequiredError();
    try {
      await requireLiveVoiceConsent(deps.prisma, actor, deploymentLiveRecipient(live));
    } catch (error) {
      if (error instanceof ClientError && error.code === "AI_CONSENT_REQUIRED")
        throw new LiveConsentRequiredError();
      throw error;
    }
    return;
  }
  const status = await aiConsentStatus(deps, actor, { uses: ["live"] });
  if (status.recipients.some((recipient) => !recipient.allowed))
    throw new LiveConsentRequiredError();
}

/**
 * The member a ticket was minted for, only while the sign-in it names still lives and they still
 * belong to the Space. Null for anything else, with no hint why.
 */
export async function planActor(
  prisma: PrismaClient,
  plan: Pick<LivePlan, "userId" | "spaceId" | "authSessionId">,
): Promise<Actor | null> {
  return runAsSystem("check a live call's sign-in", async () => {
    const session = await prisma.session.findFirst({
      where: { id: plan.authSessionId, userId: plan.userId, expiresAt: { gt: new Date() } },
      select: { id: true, activeOrganizationId: true, user: { select: { id: true, email: true } } },
    });
    if (!session) return null;
    try {
      return await requireMembership(prisma, session.user, plan.spaceId, session);
    } catch (error) {
      if (error instanceof IsolationError) return null;
      throw error;
    }
  });
}

/**
 * The call may go on: the sign-in is unexpired, the member is still in a Space that is not being
 * deleted, the bot is not archived, live consent is still on file, and a call on the member's own
 * connection still has that connection with live switched on.
 */
export async function sessionStillValid(
  deps: RouterDeps,
  actor: Actor,
  plan: LivePlan,
): Promise<boolean> {
  const [session, member, bot] = await runAsSystem("recheck a live call's authorization", () =>
    Promise.all([
      deps.prisma.session.findFirst({
        where: { id: plan.authSessionId, userId: plan.userId, expiresAt: { gt: new Date() } },
        select: { id: true },
      }),
      deps.prisma.spaceMember.findFirst({
        where: { spaceId: plan.spaceId, userId: plan.userId, space: { deletingAt: null } },
        select: { spaceId: true },
      }),
      deps.prisma.bot.findFirst({
        where: { id: plan.botId, spaceId: plan.spaceId, archivedAt: null },
        select: { id: true },
      }),
    ]),
  );
  if (!session || !member || !bot) return false;
  if (plan.funding === "user" && (await chooseLive(deps, actor))?.funding !== "user") return false;
  try {
    await requireLiveConsent(deps, actor, plan.funding);
    return true;
  } catch (error) {
    if (error instanceof LiveConsentRequiredError) return false;
    throw error;
  }
}

/**
 * The closure the orchestrator polls. A database failure keeps the call until the next check;
 * only a clear no ends it.
 */
export function stillAuthorized(
  deps: RouterDeps,
  actor: Actor,
  plan: LivePlan,
): () => Promise<boolean> {
  return async () => {
    try {
      return await sessionStillValid(deps, actor, plan);
    } catch (error) {
      getLogger().warn("live call authorization check failed", {
        "session.id": plan.sessionId,
        error: error instanceof Error ? error.name : "unknown",
      });
      return true;
    }
  };
}
