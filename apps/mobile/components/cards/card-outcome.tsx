import type { ColorTokens } from "@rakazo/ui-tokens";
import { fontWeight, typeScale } from "@rakazo/ui-tokens";
import type { ViewProps } from "react-native";
import { Text, View } from "react-native";
import { NativeSymbol } from "../native/native-symbol";

/** How a card's request ended: done (sent, approved, connected), turned down, or timed out. */
export type CardOutcomeTone = "done" | "declined" | "expired";

const SYMBOLS = {
  done: { ios: "checkmark.circle.fill", android: "checkmark-circle" },
  declined: { ios: "xmark.circle", android: "close-circle-outline" },
  expired: { ios: "clock", android: "time-outline" },
} as const;

/**
 * The quiet line a card settles to once its request is answered: a small mark and the outcome.
 * Only a finished request takes the success colour; the others stay grey.
 */
export function CardOutcome({
  tokens,
  tone,
  label,
  accessibilityActions,
  onAccessibilityAction,
}: {
  tokens: ColorTokens;
  tone: CardOutcomeTone;
  label: string;
  accessibilityActions?: ViewProps["accessibilityActions"];
  onAccessibilityAction?: ViewProps["onAccessibilityAction"];
}) {
  const color = tone === "done" ? tokens.success : tokens.mutedForeground;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <NativeSymbol {...SYMBOLS[tone]} size={16} color={color} />
      <Text
        accessibilityActions={accessibilityActions}
        onAccessibilityAction={onAccessibilityAction}
        style={{
          ...typeScale.secondary,
          flexShrink: 1,
          fontWeight: fontWeight.medium,
          color,
        }}
      >
        {label}
      </Text>
    </View>
  );
}
