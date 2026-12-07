import {
  isVoiceProviderId,
  liveDeploymentModelSupported,
  liveModelEntry,
  liveVoiceSupported,
  voiceDeploymentConnectionSupported,
  voiceDeploymentModelSupported,
  voiceTranscriptionUsageUnit,
} from "@rakazo/adapters";
import { z } from "zod";

const price = z
  .object({
    model: z.string().trim().min(1),
    unit: z.enum(["characters", "seconds", "tokens"]),
    microsPerUnit: z.number().nonnegative().finite(),
    // A bounded reservation, retained when a provider does not return usage.
    maxRequestMicros: z.number().int().positive().safe(),
    source: z.string().url(),
    version: z.string().min(1),
  })
  .strict();

const httpEndpoint = z.url({ protocol: /^https?$/ });

const liveConnection = z
  .object({ plaintext: z.string().trim().min(1), baseUrl: httpEndpoint.optional() })
  .strict();

const livePrice = z
  .object({
    unit: z.enum(["seconds", "tokens"]),
    microsPerUnit: z.number().positive().finite(),
    /** What a second costs while the call only stands by, when the provider bills that differently. */
    standbyMicrosPerUnit: z.number().nonnegative().finite().optional(),
    source: z.string().url(),
    version: z.string().min(1),
  })
  .strict();

/** Live voice calls the operator funds. Absent means no operator-funded live calls. */
const liveSchema = z
  .object({
    /** Defaults to the speech provider. */
    provider: z.string().min(1).optional(),
    /** Defaults to the speech connection, and is required for a different provider. */
    connection: liveConnection.optional(),
    model: z.string().trim().min(1),
    voiceId: z.string().min(1),
    maxSessionSeconds: z.number().int().min(60).max(3600).default(1800),
    idleTimeoutSeconds: z.number().int().min(30).max(600).default(120),
    /** How long a call may stand by while work runs in the background. */
    standbyMaxSeconds: z.number().int().min(60).max(1800).default(600),
    maxConcurrentSessions: z.number().int().positive().optional(),
    price: livePrice,
  })
  .strict();

const deploymentVoiceSchema = z
  .object({
    provider: z.string().min(1),
    connection: z
      .object({
        plaintext: z.string().trim().min(1),
        baseUrl: httpEndpoint.optional(),
        sttBaseUrl: httpEndpoint.optional(),
        sttApiKey: z.string().optional(),
        ttsModel: z.string().trim().min(1).optional(),
        sttModel: z.string().trim().min(1).optional(),
      })
      .strict(),
    voiceId: z.string().min(1),
    allowUnmeteredUsage: z.boolean().optional(),
    pricing: z.object({ synthesize: price, transcribe: price }).strict(),
    live: liveSchema.optional(),
  })
  .strict();

type ParsedLive = z.infer<typeof liveSchema>;
/** The live block with the provider and connection it defaults from the speech ones filled in. */
export type DeploymentLiveVoice = Omit<ParsedLive, "provider" | "connection"> & {
  provider: string;
  connection: z.infer<typeof liveConnection>;
};
export type DeploymentVoice = Omit<z.infer<typeof deploymentVoiceSchema>, "live"> & {
  live?: DeploymentLiveVoice;
};

/** Throws on anything a live call could not run with; the caller reports one generic message. */
function resolveLive(
  config: z.infer<typeof deploymentVoiceSchema>,
  live: ParsedLive,
): DeploymentLiveVoice {
  const provider = live.provider ?? config.provider;
  // The speech key belongs to the speech provider and is never sent to another one.
  if (!live.connection && provider !== config.provider) throw new Error("Invalid live voice");
  const connection = live.connection ?? {
    plaintext: config.connection.plaintext,
    ...(config.connection.baseUrl ? { baseUrl: config.connection.baseUrl } : {}),
  };
  if (
    !isVoiceProviderId(provider) ||
    !voiceDeploymentConnectionSupported(provider, connection) ||
    !liveDeploymentModelSupported(provider, live.model) ||
    !liveVoiceSupported(provider, live.model, live.voiceId) ||
    liveModelEntry(provider, live.model)?.billing !== live.price.unit ||
    (live.price.unit === "tokens" && config.allowUnmeteredUsage !== true)
  )
    throw new Error("Invalid live voice");
  return { ...live, provider, connection };
}

/** Deliberately omit validation details: they can contain secret input values. */
export function deploymentVoiceFromEnv(
  value: string | undefined,
  allowPrivateEndpoint = false,
): DeploymentVoice | undefined {
  if (!value) return undefined;
  try {
    const config = deploymentVoiceSchema.parse(JSON.parse(value));
    const connection = {
      ...config.connection,
      ttsModel: config.pricing.synthesize.model,
      sttModel: config.pricing.transcribe.model,
    };
    if (
      !isVoiceProviderId(config.provider) ||
      !voiceDeploymentConnectionSupported(config.provider, connection, { allowPrivateEndpoint }) ||
      !voiceDeploymentModelSupported(config.provider, config.pricing.synthesize.model) ||
      !voiceDeploymentModelSupported(
        config.provider,
        config.pricing.transcribe.model,
        "transcribe",
      ) ||
      (config.connection.ttsModel &&
        config.connection.ttsModel !== config.pricing.synthesize.model) ||
      (config.connection.sttModel && config.connection.sttModel !== config.pricing.transcribe.model)
    ) {
      throw new Error("Invalid deployment speech configuration");
    }
    const { synthesize, transcribe } = config.pricing;
    const reported = voiceTranscriptionUsageUnit(config.provider, transcribe.model);
    if (
      (reported !== undefined && reported !== transcribe.unit) ||
      ((synthesize.unit !== "characters" || reported === undefined || reported === "tokens") &&
        config.allowUnmeteredUsage !== true)
    ) {
      throw new Error("Invalid deployment speech metering policy");
    }
    const { live, ...speech } = config;
    return {
      ...speech,
      connection,
      ...(live ? { live: resolveLive(config, live) } : {}),
    };
  } catch {
    throw new Error("Invalid DEPLOYMENT_VOICE connection or pricing policy");
  }
}
