import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import Animated, { FadeOut, useReducedMotion, ZoomIn } from "react-native-reanimated";
import { mobileTokens } from "../../lib/appearance/appearance";
import { motion } from "../../lib/appearance/motion";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import type { ActivityMarkBot } from "../bots/activity-mark";
import { ActivityMark } from "../bots/activity-mark";
import { ScrollToBottomButton } from "./scroll-to-bottom-button";
import { ActivitySymbol, ToolSymbol } from "./tool-activity";
/** The bots still working on a reply, under the newest message. */
export function ThreadWorkingFooter({
  bots,
  label,
  tool,
  atBottom,
}: {
  bots: ReadonlyArray<ActivityMarkBot & { name?: string }>;
  label: string;
  tool: boolean;
  atBottom: boolean;
}) {
  const tokens = mobileTokens();
  if (bots.length === 0) return null;
  return (
    <View
      accessibilityLabel={label}
      accessibilityLiveRegion="polite"
      style={{ minHeight: 44, marginTop: 12, flexDirection: "row", alignItems: "center", gap: 8 }}
    >
      <ActivityMark bots={bots} atBottom={atBottom} />
      <View
        style={{
          ...shape.option,
          flexDirection: "row",
          gap: 8,
          alignItems: "center",
          backgroundColor: tokens.surfaceHeader,
          paddingHorizontal: 12,
          paddingVertical: 8,
          flexShrink: 1,
        }}
      >
        {tool ? <ToolSymbol label={label} /> : null}
        <Text
          style={{ ...typeScale.secondary, color: tokens.mutedForeground, flexShrink: 1 }}
          numberOfLines={2}
        >
          {label}
        </Text>
        <ActivitySymbol status="running" />
      </View>
    </View>
  );
}

export function LoadEarlierButton({ loading, onPress }: { loading: boolean; onPress: () => void }) {
  const tokens = mobileTokens();
  const { t } = useLingui();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: loading, busy: loading }}
      disabled={loading}
      onPress={onPress}
      style={dimOnPress({
        ...shape.pill,
        minHeight: shape.circle.height,
        backgroundColor: tokens.muted,
        alignSelf: "center",
        alignItems: "center",
        flexDirection: "row",
        gap: 8,
        paddingHorizontal: 16,
        paddingVertical: 10,
      })}
    >
      {loading ? (
        <ActivityIndicator color={tokens.mutedForeground} accessibilityLabel={t`Loading…`} />
      ) : null}
      <Text style={{ ...typeScale.label, flexShrink: 1, color: tokens.foreground }}>
        {t`Load earlier messages`}
      </Text>
    </Pressable>
  );
}

/** Floats over the column's trailing corner, with a dot while newer messages wait below. */
export function JumpToLatestButton({
  bottomInset,
  insetEnd,
  unread,
  onPress,
}: {
  bottomInset: number;
  /** Distance from the trailing screen edge to the chat column. */
  insetEnd: number;
  unread: boolean;
  onPress: () => void;
}) {
  const tokens = mobileTokens();
  const { t } = useLingui();
  const reducedMotion = useReducedMotion();
  return (
    <Animated.View
      entering={
        reducedMotion
          ? undefined
          : ZoomIn.duration(motion.duration.quick)
              .easing(motion.easing.out)
              .withInitialValues({ transform: [{ scale: 0.85 }] })
      }
      exiting={reducedMotion ? undefined : FadeOut.duration(motion.duration.press)}
      style={{ position: "absolute", end: insetEnd, bottom: bottomInset + 12 }}
    >
      <ScrollToBottomButton
        accessibilityLabel={unread ? t`Jump to latest, new messages` : t`Jump to latest`}
        onPress={onPress}
      />
      {unread ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 3,
            end: 3,
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: tokens.primary,
          }}
        />
      ) : null}
    </Animated.View>
  );
}
