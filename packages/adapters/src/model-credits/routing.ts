import type { SecretStore } from "@rakazo/adapter-kit";
import { SecretStoreUnavailableError } from "@rakazo/adapter-kit";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { runAsSystem } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { modelProviderDefinition } from "../models/model-provider-registry.js";
import { parseModelSecret } from "../models/model-secret.js";
import type { CatalogReads } from "../runtime/pi/models/pi-live-catalog.js";
import { readOnce } from "../runtime/pi/models/pi-live-catalog.js";
import type { ModelCreditOffering } from "./offerings.js";

export class ModelCreditConnectionUnavailableError extends ClientError {
  constructor(message = "Approved model connection is unavailable") {
    super("BAD_REQUEST", message, "MODEL_CREDIT_CONNECTION_UNAVAILABLE");
  }
}

async function loadCreditConnection(
  prisma: PrismaClient,
  secrets: Pick<SecretStore, "load">,
  offering: ModelCreditOffering,
  reads?: CatalogReads,
) {
  return readOnce(
    reads,
    `credit-connection:${JSON.stringify([offering.provider, offering.connectionId])}`,
    async () => {
      if (!modelProviderDefinition(offering.provider))
        throw new ModelCreditConnectionUnavailableError("Unknown approved model provider");
      return runAsSystem("load approved model credit connection", async () => {
        const connection = await prisma.userModelCredential.findUnique({
          where: { id: offering.connectionId },
        });
        if (!connection || connection.provider !== offering.provider)
          throw new ModelCreditConnectionUnavailableError();
        const stored = await prisma.secret.findFirst({
          where: { id: connection.secretId, userId: connection.userId, spaceId: null },
        });
        if (!stored) throw new ModelCreditConnectionUnavailableError();
        let plaintext: string;
        try {
          plaintext = await secrets.load(stored.ciphertext, stored.id);
        } catch (error) {
          getLogger().warn("approved model credit connection secret is unavailable", {
            offeringId: offering.id,
            provider: offering.provider,
          });
          if (error instanceof SecretStoreUnavailableError) throw error;
          throw new ModelCreditConnectionUnavailableError();
        }
        let secret: ReturnType<typeof parseModelSecret>;
        try {
          secret = parseModelSecret(plaintext);
        } catch {
          // Parser diagnostics can contain credential values; identify the offering only.
          getLogger().warn("approved model credit connection has an invalid stored secret", {
            offeringId: offering.id,
            provider: offering.provider,
          });
          throw new ModelCreditConnectionUnavailableError();
        }
        if (secret.kind !== "api_key" || !secret.key.trim())
          throw new ModelCreditConnectionUnavailableError(
            "Approved model connection requires an API key",
          );
        return { connection, secret };
      });
    },
  );
}

/** Recovery uses the reservation's original connection, including after an offering is withdrawn. */
export async function modelCreditUsageLookup(
  prisma: PrismaClient,
  secrets: Pick<SecretStore, "load">,
  offering: ModelCreditOffering,
) {
  const create = modelProviderDefinition(offering.provider)?.usageLookup;
  if (!create) return undefined;
  const { secret } = await loadCreditConnection(prisma, secrets, offering);
  const lookup = create(secret.key);
  return {
    provider: lookup.provider,
    async lookupUsage(requestId: string) {
      try {
        return await lookup.lookupUsage(requestId);
      } catch {
        // Provider diagnostics may echo the stored key. The reconciler reports this safe error.
        throw new Error("Approved model usage lookup unavailable");
      }
    },
  };
}
