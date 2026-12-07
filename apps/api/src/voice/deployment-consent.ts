import { aiRecipient } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { AI_DISCLOSURE_VERSION } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import type { DeploymentLiveVoice, DeploymentVoice } from "./deployment-config.js";

/** Shared disclosure identity for each operation's actual deployment endpoint. */
export function deploymentVoiceRecipients(
  deployment: DeploymentVoice,
  operations: { synthesize: boolean; transcribe: boolean },
) {
  const { provider, connection } = deployment;
  const recipients = [];
  if (operations.synthesize || (operations.transcribe && !connection.sttBaseUrl))
    recipients.push(aiRecipient({ provider, use: "voice", baseUrl: connection.baseUrl }));
  if (operations.transcribe && connection.sttBaseUrl)
    recipients.push(aiRecipient({ provider, use: "voice", baseUrl: connection.sttBaseUrl }));
  return recipients.filter((recipient) => recipient !== null);
}

/** The recipient of an operator-funded live call: its own endpoint, apart from the speech ones. */
export function deploymentLiveRecipient(live: DeploymentLiveVoice) {
  return aiRecipient({ provider: live.provider, use: "live", baseUrl: live.connection.baseUrl });
}

/** Whether the owner approved every one of these recipients under the current disclosure. */
async function hasConsentToRecipients(
  prisma: Pick<PrismaClient, "aiDataConsent">,
  owner: Pick<Actor, "userId" | "spaceId">,
  recipients: ReadonlyArray<{ key: string }>,
): Promise<boolean> {
  if (!recipients.length) return true;
  const consents = await prisma.aiDataConsent.findMany({
    where: {
      userId: owner.userId,
      spaceId: owner.spaceId,
      version: AI_DISCLOSURE_VERSION,
      recipientKey: { in: recipients.map((recipient) => recipient.key) },
    },
    select: { recipientKey: true },
  });
  const allowed = new Set(consents.map((consent) => consent.recipientKey));
  return recipients.every((recipient) => allowed.has(recipient.key));
}

/** Deployment speech may share data only with the recipients the owner already approved. */
export function hasDeploymentVoiceConsent(
  prisma: Pick<PrismaClient, "aiDataConsent">,
  owner: Pick<Actor, "userId" | "spaceId">,
  deployment: DeploymentVoice,
  operations: { synthesize: boolean; transcribe: boolean },
): Promise<boolean> {
  return hasConsentToRecipients(prisma, owner, deploymentVoiceRecipients(deployment, operations));
}

const CONSENT_REQUIRED = "Review voice data sharing before continuing.";

export async function requireDeploymentVoiceConsent(
  prisma: Pick<PrismaClient, "aiDataConsent">,
  owner: Pick<Actor, "userId" | "spaceId">,
  deployment: DeploymentVoice,
  operation: "synthesize" | "transcribe",
): Promise<void> {
  if (
    !(await hasDeploymentVoiceConsent(prisma, owner, deployment, {
      synthesize: operation === "synthesize",
      transcribe: operation === "transcribe",
    }))
  )
    throw new ClientError("FORBIDDEN", CONSENT_REQUIRED, "AI_CONSENT_REQUIRED");
}

/**
 * A live call streams the member's voice to its provider, which speech consent never covered, so
 * it needs its own approval, whether the member's key or the deployment's pays. A provider that
 * receives nothing outside this server has no recipient.
 */
export async function requireLiveVoiceConsent(
  prisma: Pick<PrismaClient, "aiDataConsent">,
  owner: Pick<Actor, "userId" | "spaceId">,
  recipient: { key: string } | null | undefined,
): Promise<void> {
  if (!(await hasConsentToRecipients(prisma, owner, recipient ? [recipient] : [])))
    throw new ClientError("FORBIDDEN", CONSENT_REQUIRED, "AI_CONSENT_REQUIRED");
}
