import { Trans, useLingui } from "@lingui/react/macro";
import type { UiSurfaceIntent } from "@rakazo/chat-ui/ui-surface";
import { useUiSurface } from "@rakazo/chat-ui/ui-surface";
import { useExternalLinkOpener } from "@rakazo/chat-ui/web";
import type { ThreadMessage, UiSubmission } from "@rakazo/contracts";
import { newClientId } from "@rakazo/core";
import { SectionHeading } from "@rakazo/ui-web";
import { Check } from "@rakazo/ui-web/icons";
import { useRef } from "react";
import type { ArtifactTarget } from "../../../lib/pages/artifact-open";
import { useSave } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { BuiCard } from "../../ai/primitives";
import { Notice } from "../../Notice";
import { UiComponentView } from "./UiComponentView";
import { UiViewContext } from "./ui-view";

export type UiBlock = Extract<ThreadMessage["blocks"][number], { kind: "ui" }>;

/**
 * A bot-composed interface in a chat message. The surface is drawn from its data, a submit goes
 * to the server as `threads.uiAction` (which checks it against the stored surface), and a link
 * opens through the same prompt as chat links.
 */
export function UiSurfaceCard({
  block,
  messageId,
  target,
}: {
  block: UiBlock;
  messageId: string;
  target: ArtifactTarget;
}) {
  const { t, i18n } = useLingui();
  const { open, dialog } = useExternalLinkOpener();
  const send = useSave({
    save: (submission: UiSubmission, rpc) =>
      rpc.threads.uiAction({ ...target, messageId, submission, clientNonce: newClientId() }),
  });
  const version = JSON.stringify(block);
  // Which stored block a send was made from: once the server changes it, the block says.
  const sentFrom = useRef<string>(undefined);
  const onIntent = (intent: UiSurfaceIntent) => {
    if (intent.kind === "open") return open(intent.url);
    sentFrom.current = version;
    send.run(intent.submission);
  };
  const state = useUiSurface(block, onIntent, i18n.locale);
  const { surface } = state;
  const delivered =
    send.input && !send.pending && !send.error && sentFrom.current === version
      ? send.input
      : undefined;
  const action = delivered ? surface.actions?.[delivered.action] : undefined;
  // The server marks the block sent a moment after the request returns; hold it until then.
  const sent = state.readOnly || (action?.type === "submit" && action.once !== false);
  const locked = sent || send.pending;

  return (
    <BuiCard data-testid="ui-surface-card" className="w-full min-w-0 max-w-xl px-5 py-4">
      <UiViewContext.Provider
        value={{
          state,
          locale: i18n.locale,
          locked,
          sendingAction: send.pending ? send.input?.action : undefined,
        }}
      >
        {surface.title ? (
          <SectionHeading as="h3" className="mb-3 wrap-anywhere" dir="auto">
            {surface.title}
          </SectionHeading>
        ) : null}
        <UiComponentView id={surface.root} depth={0} />
      </UiViewContext.Provider>
      {send.error ? (
        <Notice tone="error" className="mt-3">
          {errorText(send.error, t`Could not send this`)}
        </Notice>
      ) : null}
      {sent ? (
        <div className="mt-3.5 flex items-center gap-1.5 text-body font-medium text-muted-foreground">
          <Check aria-hidden className="size-4" />
          <Trans>Sent</Trans>
        </div>
      ) : null}
      {dialog}
    </BuiCard>
  );
}
