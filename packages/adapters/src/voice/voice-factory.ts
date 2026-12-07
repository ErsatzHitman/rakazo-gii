import type { LiveVoiceProvider, VoiceProvider, VoiceUsage } from "@rakazo/adapter-kit";
import type { LiveTransportKind, LiveVoiceCatalog, VoiceCatalogEntry } from "@rakazo/contracts";
import type { VoiceConnectionFields, VoiceProviderOptions } from "./voice-provider-descriptor.js";
import type { VoiceProviderId } from "./voice-providers.js";
import { knownVoiceProvider, voiceProviders } from "./voice-providers.js";

export function listVoiceCatalog(options: VoiceProviderOptions = {}): VoiceCatalogEntry[] {
  return Object.entries(voiceProviders).flatMap(([id, provider]) =>
    (provider.available?.() ?? true) && (provider.listed?.(options) ?? true)
      ? [{ id, ...provider.catalog }]
      : [],
  );
}

export function voiceCatalogEntry(id: string): VoiceCatalogEntry | undefined {
  const provider = knownVoiceProvider(id);
  return provider && { id, ...provider.catalog };
}

export function isVoiceProviderId(value: string): value is VoiceProviderId {
  const provider = knownVoiceProvider(value);
  return !!provider && (provider.available?.() ?? true);
}

export function createVoiceProvider(
  kind: string,
  options: VoiceProviderOptions = {},
): VoiceProvider {
  if (isVoiceProviderId(kind)) return voiceProviders[kind].create(options);
  throw new Error(
    `Unknown voice provider "${kind}". Use ${Object.keys(voiceProviders).filter(isVoiceProviderId).join(" | ")}.`,
  );
}

/** A provider this server can run that holds live calls, or undefined. */
function liveProvider(id: string) {
  const definition = knownVoiceProvider(id);
  return definition?.live && definition.catalog.live && (definition.available?.() ?? true)
    ? { definition, live: definition.live, catalog: definition.catalog.live }
    : undefined;
}

/** Providers that can hold a live call and that Settings offers, in the voice catalog's order. */
export function listLiveCatalog(
  options: VoiceProviderOptions = {},
): Array<{ id: string } & LiveVoiceCatalog> {
  return Object.keys(voiceProviders).flatMap((id) => {
    const provider = liveProvider(id);
    return provider && (provider.definition.listed?.(options) ?? true)
      ? [{ id, ...provider.catalog }]
      : [];
  });
}

export function liveVoiceCatalog(id: string): LiveVoiceCatalog | undefined {
  return liveProvider(id)?.catalog;
}

export function createLiveVoiceProvider(
  kind: string,
  options: VoiceProviderOptions = {},
): LiveVoiceProvider {
  const provider = liveProvider(kind);
  if (!provider) throw new Error(`Unknown live voice provider "${kind}".`);
  return provider.live.create(options);
}

export function liveModelEntry(
  provider: string,
  model: string,
): LiveVoiceCatalog["models"][number] | undefined {
  return liveVoiceCatalog(provider)?.models.find((entry) => entry.id === model);
}

export function liveVoiceSupported(provider: string, model: string, voiceId: string): boolean {
  return !!liveModelEntry(provider, model)?.voices.some((voice) => voice.id === voiceId);
}

export function liveDeploymentModelSupported(provider: string, model: string): boolean {
  return !!liveModelEntry(provider, model);
}

/** First of the model's transports (provider preference order) that the client also offered; undefined = turn-based. */
export function pickLiveTransport(
  provider: string,
  model: string,
  offered: readonly LiveTransportKind[],
): LiveTransportKind | undefined {
  return liveModelEntry(provider, model)?.transports.find((transport) =>
    offered.includes(transport),
  );
}

export class NoVoiceConfigured extends Error {
  readonly reason: "key" | "voice";

  constructor(reason: "key" | "voice") {
    super(
      reason === "key"
        ? "Add a voice provider key in Voice settings to turn on speaking."
        : "Pick a voice in Voice settings.",
    );
    this.reason = reason;
    this.name = "NoVoiceConfigured";
  }
}

export { isSpeechModelId, MAX_SPEAK_CHARS } from "./voice-http.js";
export const MAX_TRANSCRIBE_BYTES = 8 * 1024 * 1024;

export function voiceDeploymentModelSupported(
  provider: string,
  model: string,
  operation: "synthesize" | "transcribe" = "synthesize",
): boolean {
  const definition = knownVoiceProvider(provider);
  const fixed =
    operation === "synthesize" ? definition?.synthesisModel : definition?.transcriptionModel;
  return !!definition && (!fixed || fixed === model);
}

/** Endpoint fields must affect dispatch whenever consent uses them to identify a recipient. */
export function voiceDeploymentConnectionSupported(
  provider: string,
  connection: VoiceConnectionFields,
  options: VoiceProviderOptions = {},
): boolean {
  const definition = knownVoiceProvider(provider);
  if (!definition || (connection.sttApiKey !== undefined && !connection.sttBaseUrl)) return false;
  if (definition.customEndpoints) {
    if (!connection.baseUrl) return false;
  } else if (
    [connection.baseUrl, connection.sttBaseUrl, connection.sttApiKey].some(
      (value) => value !== undefined,
    )
  ) {
    return false;
  }
  definition.validateConnection?.(connection, options);
  return true;
}

/** Undefined requires explicit operator acceptance of manual cost reconciliation. */
export function voiceTranscriptionUsageUnit(
  provider: string,
  model: string,
): VoiceUsage["unit"] | undefined {
  return knownVoiceProvider(provider)?.transcriptionUsageUnit?.(model);
}
