import type { ModelCallObserver } from "@rakazo/adapter-kit";
import { HOSTED_MODEL_CREDITS_REQUIRED_ERROR } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  creditAccount,
  organizationForMember,
  recordModelCreditReceipt,
  reserveModelCredits,
} from "@rakazo/db";

export class HostedModelCreditsRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HostedModelCreditsRequiredError";
  }
}

/** The member belongs to no organization that could hold model credits. */
export class ModelCreditAccountUnavailableError extends Error {
  constructor() {
    super("Model credit account is unavailable");
    this.name = "ModelCreditAccountUnavailableError";
  }
}

/** Only deployment credentials are metered; a personal connection never reaches this boundary. */
export async function hostedModelCreditObserver(
  prisma: PrismaClient,
  scope: { userId: string; spaceId: string },
): Promise<ModelCallObserver> {
  const membership = await organizationForMember(prisma, scope);
  if (!membership) throw new ModelCreditAccountUnavailableError();
  const account = await creditAccount(prisma, membership.organizationId);
  if (account.mode !== "credits" && account.balanceMicros <= 0n)
    throw new HostedModelCreditsRequiredError(HOSTED_MODEL_CREDITS_REQUIRED_ERROR);
  return {
    beforeCall: async (call) => {
      const reservation = await reserveModelCredits(
        prisma,
        membership.organizationId,
        call.maxCostUsd ?? Number.NaN,
        {
          callId: call.callId,
          userId: scope.userId,
          spaceId: scope.spaceId,
          runId: call.runId,
          provider: call.provider,
          model: call.modelId,
        },
      );
      return reservation;
    },
    afterCall: async (reservationId, usage) => {
      const receipt = usage ?? {
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        usageSource: "not-started",
      };
      await recordModelCreditReceipt(prisma, reservationId, receipt);
      return receipt;
    },
    onRequestId: async (id, providerRequestId) => {
      await prisma.modelCreditEntry.updateMany({
        where: { id, providerRequestId: null },
        data: { providerRequestId },
      });
    },
  };
}
