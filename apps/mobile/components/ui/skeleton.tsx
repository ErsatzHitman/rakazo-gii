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
import { native, useThemedStyles } from "../../lib/native/native";
import {
  COMPACT_GAP,
  COMPACT_INSET,
  LEADING_COLUMN,
  ROW_GAP,
  useStackedSettings,
} from "../settings/leading-width";

const WIDTHS: readonly DimensionValue[] = ["62%", "48%", "70%", "58%", "54%"];

/**
 * Sweep the highlight across the placeholder lines only. The whole list is one progress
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
  const compact = useStackedSettings();
  const scale = Math.min(fontScale, MAX_FONT_SCALE);
  const inset = compact ? COMPACT_INSET : shape.row.paddingHorizontal;
  const gap = compact ? COMPACT_GAP : ROW_GAP;
  const mark = tile ? shape.tile.width : leading ? LEADING_COLUMN : 0;
  const textInset = inset + (mark ? mark + gap : 0);
  const textHeight = typeScale.body.lineHeight + (detail ? 2 + typeScale.secondary.lineHeight : 0);
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(-1);
  useEffect(() => {
    if (reducedMotion) return;
    progress.set(
      withRepeat(
        withTiming(1, { duration: motion.duration.pulse, easing: motion.easing.inOut }),
        -1,
        false,
      ),
    );
    return () => cancelAnimation(progress);
  }, [progress, reducedMotion]);
  const sweep = useAnimatedStyle(() => ({
    transform: [{ translateX: `${progress.get() * 100}%` as const }],
  }));
  const highlight = reducedMotion ? null : <Animated.View style={[styles.highlight, sweep]} />;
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
          <View style={[styles.row, { paddingHorizontal: inset, gap }]}>
            {tile ? <View style={styles.tile} /> : leading ? <View style={styles.leading} /> : null}
            <View style={[styles.lines, { minHeight: textHeight * scale }]}>
              <View style={[styles.line, { width: WIDTHS[index % WIDTHS.length] }]}>
                {highlight}
              </View>
              {detail ? <View style={[styles.line, styles.detail]}>{highlight}</View> : null}
            </View>
          </View>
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
    lines: { flex: 1, justifyContent: "center", gap: 8 },
    highlight: { ...StyleSheet.absoluteFill, backgroundColor: native.groupedCell, opacity: 0.45 },
    line: { ...shape.pill, overflow: "hidden", height: 12, backgroundColor: native.fillPressed },
    detail: { height: 10, width: "38%", opacity: 0.7 },
  });
}
