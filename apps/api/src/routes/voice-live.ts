import { liveVoiceCatalog } from "@rakazo/adapters";
import { ClientError } from "@rakazo/core";
import {
  findDefaultVoiceCredential,
  lockSpaceSettings,
  Prisma,
  voicePreferenceTarget,
  withTransactionRetry,
} from "@rakazo/db";
import { LiveVoiceUnavailableError } from "../calls/live/live-errors.js";
import { toVoiceStatus, withLiveStatus } from "../calls/voice.js";
import type { RouterContext } from "./context.js";

/** `voice.live.*`: the server decides who may go live and runs the call; clients express intent. */
export function voiceLiveRoutes(ctx: RouterContext) {
  const { deps, authed, callsEnabled } = ctx;
  const service = () => {
    if (!deps.liveVoice) throw new LiveVoiceUnavailableError();
    return deps.liveVoice;
  };
  return {
    start: callsEnabled.voice.live.start.handler(async ({ context, input }) => {
      // Without the service the client keeps its turn-based call.
      if (!deps.liveVoice) return { available: false as const, reason: "off" as const };
      return deps.liveVoice.start(context.actor, input, {
        sessionId: context.sessionId,
        signal: context.signal,
      });
    }),
    end: callsEnabled.voice.live.end.handler(async ({ context, input }) => {
      await service().end(context.actor, input);
      return { ok: true as const };
    }),
    events: callsEnabled.voice.live.events.handler(async function* ({ context, input }) {
      yield* service().events(context.actor, input.sessionId, context.signal);
    }),
    setOptIn: authed.voice.live.setOptIn.handler(async ({ context, input }) => {
      const credential = await withTransactionRetry(() =>
        deps.prisma.$transaction(
          async (tx) => {
            await lockSpaceSettings(tx, context.actor);
            const target = await voicePreferenceTarget(tx, context.actor, input.scope);
            const found = await findDefaultVoiceCredential(tx, context.actor, target.scope);
            if (!found || !liveVoiceCatalog(found.provider))
              throw new ClientError(
                "BAD_REQUEST",
                "Choose a voice connection that supports live calls.",
              );
            await tx.userVoiceCredential.update({
              where: { id: found.id },
              data: { liveEnabled: input.enabled },
            });
            return found;
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        ),
      );
      return withLiveStatus(deps, context.actor, input.scope, toVoiceStatus(credential));
    }),
  };
}
