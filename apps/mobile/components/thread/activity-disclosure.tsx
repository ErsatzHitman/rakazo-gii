import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { MessageBlock } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { dimOnPress } from "../../lib/appearance/press";
import { nativeTouchTarget } from "../../lib/native/native-controls";
import { NativeSymbol } from "../native/native-symbol";
import type { MessageActionProps } from "./message-bubble";

export function ActivityDisclosure({
  label,
  detail,
  children,
  kind,
  actionProps,
}: {
  label: string;
  detail?: string;
  children?: ReactNode;
  kind: "handoff" | "steps";
  actionProps: MessageActionProps;
}) {
  const [expanded, setExpanded] = useState(false);
  const tokens = mobileTokens();
  const { t } = useLingui();
  return (
    <View style={{ width: "100%" }}>
      <Pressable
        {...actionProps}
        onPress={children ? () => setExpanded(!expanded) : undefined}
        accessibilityValue={detail ? { text: detail } : undefined}
        accessibilityRole={children ? "button" : "text"}
        accessibilityState={children ? { expanded } : undefined}
        accessibilityLabel={children ? (expanded ? t`Hide ${label}` : t`Show ${label}`) : label}
        style={dimOnPress({
          minHeight: nativeTouchTarget,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingVertical: 6,
        })}
      >
        <NativeSymbol
          ios={kind === "steps" ? "list.bullet" : "arrow.left.arrow.right"}
          android={kind === "steps" ? "list-outline" : "swap-horizontal"}
          size={16}
          color={tokens.mutedForeground}
        />
        <Text style={{ flex: 1, color: tokens.mutedForeground, ...typeScale.footnote }}>
          {label}
        </Text>
        {detail ? (
          <Text style={{ color: tokens.mutedForeground, ...typeScale.footnote }}>{detail}</Text>
        ) : null}
        {children ? (
          <NativeSymbol
            ios={expanded ? "chevron.up" : "chevron.down"}
            android={expanded ? "chevron-up" : "chevron-down"}
            size={14}
            color={tokens.mutedForeground}
          />
        ) : null}
      </Pressable>
      {expanded && children ? (
        <View
          style={{
            borderStartColor: tokens.border,
            borderStartWidth: 2,
            paddingStart: 12,
            marginStart: 7,
            paddingVertical: 4,
          }}
        >
          {children}
        </View>
      ) : null}
    </View>
  );
}

type StepBlock = Extract<MessageBlock, { kind: "steps" }>;

/** Only the display label and aggregate counters belong in a receipt. */
export function ToolReceipt({
  block,
  actionProps,
}: {
  block: StepBlock;
  actionProps: MessageActionProps;
}) {
  const { t } = useLingui();
  const tokens = mobileTokens();
  const first = block.steps[0];
  if (!first) return null;
  const stepName = (value: string) =>
    /^[\p{L}][\p{L}\p{M}]*(?: [\p{L}][\p{L}\p{M}]*)*$/u.test(value) ? value : t`Tool action`;
  const count = block.steps.reduce((total, step) => total + step.count, 0);
  const name = stepName(first.label);
  const detail = count > 1 ? plural(count, { one: "# action", other: "# actions" }) : undefined;
  return (
    <ActivityDisclosure kind="steps" label={name} detail={detail} actionProps={actionProps}>
      {block.steps.map((step, index) => {
        const failed = step.outcomes?.failed;
        const stopped = step.outcomes?.stopped;
        const succeeded = step.outcomes?.succeeded;
        const summary = [
          succeeded ? t`${succeeded} succeeded` : null,
          failed ? t`${failed} failed` : null,
          stopped ? t`${stopped} stopped` : null,
        ]
          .filter(Boolean)
          .join(", ");
        return (
          <View key={index} style={{ paddingVertical: 4, gap: 2 }}>
            <Text style={{ color: tokens.foreground, ...typeScale.footnote }}>
              {stepName(step.label)}
              {step.count > 1 ? ` ×${step.count}` : ""}
            </Text>
            {summary ? (
              <Text
                style={{
                  color: failed ? tokens.destructive : tokens.mutedForeground,
                  ...typeScale.footnote,
                }}
              >
                {summary}
              </Text>
            ) : null}
          </View>
        );
      })}
    </ActivityDisclosure>
  );
}
