import type { VoiceStatus } from "@rakazo/contracts";
import { recognitionLocaleTag } from "@rakazo/core";
import type { ApiRequestContext } from "../../api/api";
import { captureApiRequestContext, currentApiBase, rpc } from "../../api/api";
import { deviceLanguage, getActiveUiLocale } from "../../i18n/i18n";
import { ensureLiveVoiceConsent } from "../../voice/voice";
import type { LiveCallHandle, LiveCallHost } from "../call-session";
import type { VoiceCallPlan } from "../voice-call-entry";
import type { LiveDeps } from "./live-driver";
import { createLiveCallStarter } from "./live-driver";
import { connectRelay } from "./live-relay";
import type { VoiceStreamPort } from "./voice-stream";
import { requestMicPermission } from "./voice-stream";

export type LiveCallOffer = { stream: VoiceStreamPort };

/**
 * Whether this call can run live: the plan uses the hosted voice provider (a device voice stays
 * on the device), the server offers live over a websocket, and this build has the audio module.
 */
export function liveCallOffer(
  status: Pick<VoiceStatus, "live"> | undefined,
  plan: VoiceCallPlan,
  stream: VoiceStreamPort | null,
): LiveCallOffer | null {
  if (plan.kind !== "provider" || !stream) return null;
  if (!status?.live?.available || !status.live.transports.includes("websocket")) return null;
  return { stream };
}

/** The live starter for a call: every request goes out with the call's own request context. */
export function liveStarterFor(
  offer: LiveCallOffer,
  call: {
    autoLanguage: boolean;
    requestContext?: ApiRequestContext;
    /** The session the call's setup began in. */
    session: number;
  },
): (host: LiveCallHost) => Promise<LiveCallHandle> {
  const { requestContext } = call;
  let pinned: Promise<ApiRequestContext> | undefined;
  const context = () =>
    // One context for the whole call, so every request belongs to the session it began in.
    (pinned ??= requestContext ? Promise.resolve(requestContext) : captureApiRequestContext());
  const deps: LiveDeps = {
    stream: offer.stream,
    apiBase: requestContext?.apiBase ?? currentApiBase(),
    connect: connectRelay,
    startSession: async (input) =>
      rpc("voice/live/start", input, { requestContext: await context() }),
    endSession: async (input) => {
      await rpc("voice/live/end", input, { requestContext: await context() });
    },
    requestMic: requestMicPermission,
    ensureConsent: async () => ensureLiveVoiceConsent(await context()),
    stopRuns: async (botId) => {
      await rpc("threads/stop", { botId }, { requestContext: await context() });
    },
    language: async () =>
      call.autoLanguage
        ? undefined
        : recognitionLocaleTag(getActiveUiLocale(), await deviceLanguage()),
  };
  return createLiveCallStarter({ deps, session: call.session });
}
