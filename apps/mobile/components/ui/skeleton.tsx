import { useLingui } from "@lingui/react/macro";
import { MAX_FONT_SCALE, typeScale } from "@rakazo/ui-tokens";
import { useEffect } from "react";
import type { DimensionValue, StyleProp, ViewStyle } from "react-native";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { motion } from "../../lib/appearance/motion";
import { shape } from "../../lib/appearance/shape";
import { stacksAtTextScale } from "../../lib/appearance/text-scale";
import { native, useThemedStyles } from "../../lib/native/native";
import { COMPACT_GAP, COMPACT_INSET, LEADING_COLUMN, ROW_GAP } from "../settings/leading-width";

const WIDTHS: readonly DimensionValue[] = ["62%", "48%", "70%", "58%", "54%"];

/**
 * Hold the surface still and pulse only the missing content. The whole list is one progress
 * indicator, including when each item has its own card.
 */
export function SkeletonList({
  rows = 4,
  leading = false,
  tile = false,
  detail = false,
  cardGap,
  accessibilityLabel,
  testID,
  style,
}: {
  rows?: number;
  /** Draw the round mark a row starts with (an avatar, an app's logo). */
  leading?: boolean;
  /** Draw the 40pt rounded tile a catalog row starts with instead of the round mark. */
  tile?: boolean;
  /** Draw a second, shorter line under each title. */
  detail?: boolean;
  /** Space between separate cards. Omit for a grouped list with inset hairlines. */
  cardGap?: number;
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const { fontScale } = useWindowDimensions();
  const compact = stacksAtTextScale(fontScale);
  const scale = Math.min(fontScale, MAX_FONT_SCALE);
  const inset = compact ? COMPACT_INSET : shape.row.paddingHorizontal;
  const gap = compact ? COMPACT_GAP : ROW_GAP;
  const mark = tile ? shape.tile.width : leading ? LEADING_COLUMN : 0;
  const textInset = inset + (mark ? mark + gap : 0);
  const textHeight = typeScale.body.lineHeight + (detail ? 2 + typeScale.secondary.lineHeight : 0);
  const reducedMotion = useReducedMotion();
  const pulse = useSharedValue(1);
  useEffect(() => {
    if (reducedMotion) return;
    pulse.set(
      withRepeat(
        withTiming(0.55, { duration: motion.duration.pulse, easing: motion.easing.inOut }),
        -1,
        true,
      ),
    );
    return () => cancelAnimation(pulse);
  }, [pulse, reducedMotion]);
  const breathing = useAnimatedStyle(() => ({ opacity: pulse.get() }));
  return (
    <View
      testID={testID}
      accessibilityLabel={accessibilityLabel ?? t`Loading`}
      accessibilityRole="progressbar"
      accessible
      style={[cardGap === undefined ? styles.card : { gap: cardGap }, style]}
    >
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} style={cardGap === undefined ? undefined : styles.card}>
          {index > 0 && cardGap === undefined ? (
            <View style={[styles.separator, { marginStart: textInset }]} />
          ) : null}
          <Animated.View style={[styles.row, { paddingHorizontal: inset, gap }, breathing]}>
            {tile ? <View style={styles.tile} /> : leading ? <View style={styles.leading} /> : null}
            <View style={[styles.lines, { minHeight: textHeight * scale }]}>
              <View style={[styles.line, { width: WIDTHS[index % WIDTHS.length] }]} />
              {detail ? <View style={[styles.line, styles.detail]} /> : null}
            </View>
          </Animated.View>
        </View>
      ))}
    </View>
  );
}

function createStyles() {
  return StyleSheet.create({
    card: {
      ...shape.card,
      overflow: "hidden",
      backgroundColor: native.groupedCell,
    },
    row: {
      ...shape.row,
      paddingVertical: 12,
      flexDirection: "row",
      alignItems: "center",
    },
    separator: {
      height: StyleSheet.hairlineWidth * 2,
      backgroundColor: native.separator,
    },
    tile: { ...shape.tile, backgroundColor: native.fillPressed },
    leading: {
      width: LEADING_COLUMN,
      height: LEADING_COLUMN,
      borderRadius: LEADING_COLUMN / 2,
      backgroundColor: native.fillPressed,
    },
    lines: { flex: 1, justifyContent: "center", gap: 10 },
    line: { ...shape.pill, height: 12, backgroundColor: native.fillPressed },
    detail: { height: 10, width: "38%", opacity: 0.7 },
  });
}
