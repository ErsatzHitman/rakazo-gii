import { useLingui } from "@lingui/react/macro";
import { useNativeLinkConfirm } from "@rakazo/chat-ui/native";
import type { UiSurfaceIntent } from "@rakazo/chat-ui/ui-surface";
import { useUiSurface } from "@rakazo/chat-ui/ui-surface";
import type { MessageBlock, UiSubmission } from "@rakazo/contracts";
import { newClientId } from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import { useRef } from "react";
import { StyleSheet, Text, View } from "react-native";
import { errorText } from "../../../lib/api/user-error";
import type { MobileArtifactTarget } from "../../../lib/artifacts/artifact-open";
import { useDateLocale } from "../../../lib/i18n/i18n";
import { useMobileTokens, useResolvedAppearance } from "../../../lib/native/native";
import { useSave } from "../../../lib/query/query";
import { useThreadReadOnly } from "../../../lib/thread/thread-read-only";
import { CardOutcome } from "../card-outcome";
import { cardSurface } from "../card-surface";
import { UiNode } from "./ui-node";
import { UiRenderContext } from "./ui-render-context";

type UiBlock = Extract<MessageBlock, { kind: "ui" }>;

const styles = StyleSheet.create({
  card: { maxWidth: 576 },
});

/**
 * An interface the bot composed for a message, drawn with the app's own controls. Local actions
 * change what the card shows; a submit goes to the server, which checks the values against the
 * stored surface and sends them as the person's next message.
 */
export function UiSurfaceCard({
  block,
  messageId,
  target,
}: {
  block: UiBlock;
  messageId: string;
  target: MobileArtifactTarget;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const scheme = useResolvedAppearance();
  const threadReadOnly = useThreadReadOnly();
  const openLink = useNativeLinkConfirm();
  const locale = useDateLocale();
  // A retry of the same values keeps its nonce, so a send whose answer was lost is not sent twice.
  const nonce = useRef<{ key: string; id: string }>(undefined);
  const send = useSave({
    save: (submission: UiSubmission, post) => {
      const key = JSON.stringify(submission);
      if (nonce.current?.key !== key) nonce.current = { key, id: newClientId() };
      return post("threads/uiAction", {
        ...target,
        messageId,
        submission,
        clientNonce: nonce.current.id,
      });
    },
  });
  const version = JSON.stringify(block);
  // Which stored block a send was made from: once the server changes it, the block says.
  const sentFrom = useRef<string>(undefined);
  const state = useUiSurface(
    block,
    (intent: UiSurfaceIntent) => {
      if (intent.kind === "open") return openLink(intent.url);
      sentFrom.current = version;
      send.run(intent.submission);
    },
    locale,
  );
  const sentAction =
    send.input && !send.pending && !send.error && sentFrom.current === version
      ? send.input.action
      : undefined;
  const sentOnce = sentAction !== undefined && isOnce(state.surface.actions?.[sentAction]);
  const done = state.readOnly || sentOnce;
  const { title } = state.surface;
  return (
    <UiRenderContext.Provider
      value={{
        state,
        tokens,
        scheme,
        locale,
        locked: done || threadReadOnly,
        sending: send.pending ? send.input?.action : undefined,
      }}
    >
      <View testID="ui-surface-card" style={[cardSurface(tokens), styles.card]}>
        {title ? (
          <Text
            accessibilityRole="header"
            style={[typeScale.cardTitle, { color: tokens.foreground }]}
          >
            {title}
          </Text>
        ) : null}
        <UiNode id={state.surface.root} />
        {send.error ? (
          <Text
            accessibilityRole="alert"
            style={[typeScale.caption, { color: tokens.destructive }]}
          >
            {errorText(send.error, t`Could not submit this answer`)}
          </Text>
        ) : null}
        {done ? <CardOutcome tokens={tokens} tone="done" label={t`Sent`} /> : null}
      </View>
    </UiRenderContext.Provider>
  );
}

/** A submit leaves the surface read-only unless it says `once: false`. */
function isOnce(action: { type: string; once?: boolean } | undefined): boolean {
  return action?.type === "submit" && action.once !== false;
}
