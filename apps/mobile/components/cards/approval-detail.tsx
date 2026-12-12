import { ph, t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { MessageBlock } from "@rakazo/contracts";
import { isApprovalAskBlock, selectedAskActionLabel } from "@rakazo/core";
import { fontWeight, typeScale } from "@rakazo/ui-tokens";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { fonts } from "../../lib/appearance/fonts";
import { dimOnPress } from "../../lib/appearance/press";
import { allowsSpace } from "../../lib/cards/ask-action-label";
import { NativeSymbol } from "../native/native-symbol";
import type { MessageActionProps } from "../thread/message-bubble";

type AskAction = NonNullable<Extract<MessageBlock, { kind: "ask" }>["actions"]>[number];

function formatApprovalAnswer(
  answer: string | undefined,
  actions: AskAction[] | undefined,
  approval: boolean,
): string {
  if (!answer) return t`Answered`;
  const selectedAction = actions?.find((action) => action.id === answer);
  const outcome = selectedAction?.outcome;
  if (approval && outcome === "created") return t`Created`;
  if (approval && outcome === "cancelled") return t`Cancelled`;
  if (approval && answer === "allow")
    return allowsSpace(actions) ? t`Allowed in this space` : t`Allowed once`;
  if (approval && answer === "always") return t`Always allowed`;
  if (approval && answer === "deny") return t`Denied`;
  return t`Answered: ${ph({ answer: selectedAskActionLabel(answer, actions) })}`;
}

export function ApprovalDecision({
  block,
  question,
  actionProps,
}: {
  block: Extract<MessageBlock, { kind: "ask" }>;
  question: boolean;
  actionProps: MessageActionProps;
}) {
  const tokens = mobileTokens();
  const denied =
    block.answer === "deny" ||
    block.actions?.find((action) => action.id === block.answer)?.outcome === "cancelled";
  const success = !question && !block.expired && !denied && Boolean(block.answer);
  const label = block.expired
    ? t`Expired`
    : block.instructionUpdate
      ? denied
        ? t`Dismissed`
        : t`Allowed once`
      : formatApprovalAnswer(block.answer, block.actions, isApprovalAskBlock(block));
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{ marginTop: 12, flexDirection: "row", gap: 8, alignItems: "center" }}
    >
      {success ? (
        <NativeSymbol
          ios="checkmark.circle"
          android="checkmark-circle-outline"
          size={16}
          color={tokens.success}
        />
      ) : null}
      <Text
        {...actionProps}
        style={{
          color: success ? tokens.success : tokens.mutedForeground,
          ...typeScale.secondary,
          fontWeight: fontWeight.medium,
          flexShrink: 1,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

export function ApprovalHeading() {
  const { t } = useLingui();
  const tokens = mobileTokens();
  return (
    <View style={{ flexDirection: "row", gap: 8, alignItems: "center", marginBottom: 8 }}>
      <NativeSymbol
        ios="checkmark.shield"
        android="shield-checkmark-outline"
        color={tokens.link}
        size={16}
      />
      <Text
        style={{
          ...typeScale.secondary,
          color: tokens.link,
          fontWeight: fontWeight.medium,
          flexShrink: 1,
        }}
      >{t`Approval needed`}</Text>
    </View>
  );
}

export function AskDetail({
  block,
  approval,
  muted,
  actionProps,
}: {
  block: Extract<MessageBlock, { kind: "ask" }>;
  approval: boolean;
  muted: boolean;
  actionProps: MessageActionProps;
}) {
  const { t } = useLingui();
  const tokens = mobileTokens();
  const [expanded, setExpanded] = useState(false);
  const { detail, detailFormat } = block;
  if (!detail) return null;
  const code = detailFormat === "code" || (!detailFormat && block.approvalEffectId);
  const excerpt =
    approval &&
    detailFormat === "text" &&
    (detail.length > 160 || detail.split("\n", 3).length === 3);
  return (
    <>
      <Text
        {...(block.text ? {} : actionProps)}
        numberOfLines={excerpt && !expanded ? 2 : undefined}
        style={{
          color: detailFormat === "text" && !muted ? tokens.foreground : tokens.mutedForeground,
          marginTop: block.text ? 8 : 0,
          ...(code ? { ...typeScale.caption, fontFamily: fonts.mono } : typeScale.secondary),
        }}
      >
        {detail}
      </Text>
      {excerpt ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          style={dimOnPress({ minHeight: 44, alignSelf: "flex-start", justifyContent: "center" })}
          onPress={() => setExpanded(!expanded)}
        >
          <Text
            style={{ ...typeScale.secondary, color: tokens.link, fontWeight: fontWeight.medium }}
          >
            {expanded ? t`Show less` : t`Show full text`}
          </Text>
        </Pressable>
      ) : null}
    </>
  );
}
