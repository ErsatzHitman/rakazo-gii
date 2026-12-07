import type {
  AdapterDescriptor,
  LiveVoiceCapabilities,
  LiveVoiceProvider,
} from "@rakazo/adapter-kit";
import {
  createLiveVoiceProvider,
  liveModelEntry,
  liveVoiceCatalog,
  liveVoiceSupported,
  pickLiveTransport,
} from "@rakazo/adapters";
import type { Actor, LiveTransportKind, LiveVoiceCatalog, SettingsScope } from "@rakazo/contracts";
import { findDefaultVoiceCredential } from "@rakazo/db";
import type { RouterDeps } from "../../router.js";
import type { DeploymentLiveVoice } from "../../voice/deployment-config.js";
import { LIVE_BLOCK_SECONDS } from "../../voice/live-metering.js";
import { loadVoiceCredential } from "../voice.js";
import type { LiveLimits, LivePrice } from "./live-seams.js";

type LiveModel = LiveVoiceCatalog["models"][number];

export type LiveUnavailableReason = "off" | "not_opted_in" | "no_transport";

/** What a member's own key may run for as long as it is a live call. */
const MEMBER_LIMITS: LiveLimits = {
  maxSessionSeconds: 1800,
  idleTimeoutSeconds: 120,
  standbyMaxSeconds: 600,
};

export type LiveTargetDeps = Pick<RouterDeps, "prisma" | "secrets" | "env">;

/** Who would pay for and run a call, decided without reading any key. */
export interface LiveChoice {
  funding: "user" | "deployment";
  providerId: string;
  model: LiveModel;
  /** The member chose live on their own connection; always true when the deployment pays. */
  optedIn: boolean;
  /** The member's default connection, when the member pays. */
  credential?: { provider: string; voiceId: string };
  deployment?: DeploymentLiveVoice;
}

/** Everything a call needs. The key is for the provider only and is never returned or logged. */
export interface LiveTarget {
  provider: LiveVoiceProvider;
  providerId: string;
  descriptor: AdapterDescriptor<LiveVoiceCapabilities>;
  apiKey: string;
  model: string;
  voiceId: string;
  funding: "user" | "deployment";
  transport: LiveTransportKind;
  price?: LivePrice;
  limits: LiveLimits;
}

export type LiveTargetResolution = { target: LiveTarget } | { reason: LiveUnavailableReason };

function defaultModel(catalog: LiveVoiceCatalog): LiveModel {
  return catalog.models.find((model) => model.default) ?? catalog.models[0]!;
}

/**
 * The member's own live-capable default connection when they chose live on it, else the
 * deployment's live block. A member's connection that has not opted in is still reported, so
 * Settings can show the switch when nobody else would pay.
 */
export async function chooseLive(
  deps: LiveTargetDeps,
  actor: Pick<Actor, "userId" | "spaceId">,
  scope?: SettingsScope,
): Promise<LiveChoice | undefined> {
  const credential = await findDefaultVoiceCredential(deps.prisma, actor, scope);
  const catalog = credential ? liveVoiceCatalog(credential.provider) : undefined;
  const liveEnabled =
    credential && catalog
      ? (
          await deps.prisma.userVoiceCredential.findUnique({
            where: { id: credential.id },
            select: { liveEnabled: true },
          })
        )?.liveEnabled === true
      : false;
  const own =
    credential && catalog
      ? {
          funding: "user" as const,
          providerId: credential.provider,
          model: defaultModel(catalog),
          credential: { provider: credential.provider, voiceId: credential.voiceId },
        }
      : undefined;
  if (own && liveEnabled) return { ...own, optedIn: true };
  const deployment = deps.env.deploymentVoice?.live;
  const model = deployment && liveModelEntry(deployment.provider, deployment.model);
  if (deployment && model)
    return {
      funding: "deployment",
      providerId: deployment.provider,
      model,
      optedIn: true,
      deployment,
    };
  return own && { ...own, optedIn: false };
}

/** The transports of the choice's model that its adapter can also run. */
export function choiceTransports(
  choice: LiveChoice,
  descriptor: AdapterDescriptor<LiveVoiceCapabilities>,
): LiveTransportKind[] {
  return choice.model.transports.filter((transport) =>
    descriptor.capabilities.transports.includes(transport),
  );
}

/** What an operator-funded call is metered at; undefined when the member pays. */
export function choicePrice(
  choice: LiveChoice,
  descriptor: AdapterDescriptor<LiveVoiceCapabilities>,
): LivePrice | undefined {
  const { deployment } = choice;
  if (!deployment) return undefined;
  const { price } = deployment;
  return {
    model: deployment.model,
    unit: price.unit,
    microsPerUnit: price.microsPerUnit,
    ...(price.standbyMicrosPerUnit === undefined
      ? {}
      : { standbyMicrosPerUnit: price.standbyMicrosPerUnit }),
    startupSeconds: descriptor.capabilities.billing.startupSeconds,
    blockSeconds: LIVE_BLOCK_SECONDS,
    source: price.source,
    version: price.version,
  };
}

function choiceLimits(
  choice: LiveChoice,
  descriptor: AdapterDescriptor<LiveVoiceCapabilities>,
): LiveLimits {
  const limits = choice.deployment ?? MEMBER_LIMITS;
  const providerCap = descriptor.capabilities.maxSessionSeconds;
  return {
    maxSessionSeconds: Math.min(limits.maxSessionSeconds, providerCap ?? limits.maxSessionSeconds),
    idleTimeoutSeconds: limits.idleTimeoutSeconds,
    standbyMaxSeconds: limits.standbyMaxSeconds,
  };
}

/**
 * The provider, key, model, voice and transport a call would use, or why it cannot run. The
 * model and voice are validated against the live catalog; a speech voice the live catalog does not
 * list, and a bot's own voice, are never used.
 */
export async function resolveLiveTarget(
  deps: LiveTargetDeps,
  actor: Pick<Actor, "userId" | "spaceId">,
  options: {
    transports: readonly LiveTransportKind[];
    scope?: SettingsScope;
    signal?: AbortSignal;
  },
): Promise<LiveTargetResolution> {
  const choice = await chooseLive(deps, actor, options.scope);
  if (!choice) return { reason: "off" };
  if (!choice.optedIn) return { reason: "not_opted_in" };
  const provider = createLiveVoiceProvider(choice.providerId);
  const descriptor = provider.describe(choice.model.id);
  const transport = pickLiveTransport(
    choice.providerId,
    choice.model.id,
    options.transports.filter((offered) => choiceTransports(choice, descriptor).includes(offered)),
  );
  if (!transport) return { reason: "no_transport" };
  let apiKey: string;
  if (choice.deployment) {
    apiKey = choice.deployment.connection.plaintext;
  } else {
    // A named connection never falls back to operator funding.
    const loaded = await loadVoiceCredential(
      deps,
      actor,
      choice.providerId,
      options.scope,
      options.signal,
    );
    if (!loaded) return { reason: "off" };
    apiKey = loaded.apiKey;
  }
  const chosenVoiceId = choice.deployment?.voiceId ?? choice.credential?.voiceId;
  const preferred =
    chosenVoiceId && liveVoiceSupported(choice.providerId, choice.model.id, chosenVoiceId)
      ? chosenVoiceId
      : undefined;
  const price = choicePrice(choice, descriptor);
  return {
    target: {
      provider,
      providerId: choice.providerId,
      descriptor,
      apiKey,
      model: choice.model.id,
      voiceId: preferred || choice.model.defaultVoiceId,
      funding: choice.funding,
      transport,
      ...(price ? { price } : {}),
      limits: choiceLimits(choice, descriptor),
    },
  };
}
