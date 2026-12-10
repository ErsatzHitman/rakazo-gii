import { useLingui } from "@lingui/react/macro";
import { useEffect } from "react";
import type { DimensionValue, StyleProp, ViewStyle } from "react-native";
import { StyleSheet, View } from "react-native";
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

const WIDTHS: readonly DimensionValue[] = ["62%", "44%", "70%", "52%", "58%"];

/**
 * Stand-in rows for a list that is loading, in the shape of the grouped card the rows will
 * arrive in, so the screen does not jump when they do. The rows breathe together; with Reduce
 * Motion on they stay still.
 */
export function SkeletonList({
  rows = 4,
  leading = false,
  tile = false,
  detail = false,
  style,
}: {
  rows?: number;
  /** Draw the round mark a row starts with (an avatar, an app's logo). */
  leading?: boolean;
  /** Draw the 40pt rounded tile a catalog row starts with instead of the round mark. */
  tile?: boolean;
  /** Draw a second, shorter line under each title. */
  detail?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  const pulse = useSharedValue(1);
  useEffect(() => {
    if (reducedMotion) return;
    pulse.set(
      withRepeat(
        withTiming(0.45, { duration: motion.duration.pulse, easing: motion.easing.inOut }),
        -1,
        true,
      ),
    );
    return () => cancelAnimation(pulse);
  }, [pulse, reducedMotion]);
  const breathing = useAnimatedStyle(() => ({ opacity: pulse.get() }));
  return (
    <Animated.View
      accessibilityLabel={t`Loading`}
      accessibilityRole="progressbar"
      accessible
      style={[styles.card, breathing, style]}
    >
      {Array.from({ length: rows }, (_, index) => (
        <View key={index}>
          {index > 0 ? (
            <View
              style={[
                styles.separator,
                leading && styles.separatorBesideMark,
                tile && styles.separatorBesideTile,
              ]}
            />
          ) : null}
          <View style={styles.row}>
            {tile ? <View style={styles.tile} /> : leading ? <View style={styles.leading} /> : null}
            <View style={styles.lines}>
              <View style={[styles.line, { width: WIDTHS[index % WIDTHS.length] }]} />
              {detail ? (
                <View
                  style={[
                    styles.line,
                    styles.detail,
                    { width: WIDTHS[(index + 2) % WIDTHS.length] },
                  ]}
                />
              ) : null}
            </View>
          </View>
        </View>
      ))}
    </Animated.View>
  );
}

// The same card, row height, mark and hairline inset as a settings group's rows.
const MARK = 32;
const GAP = 12;

function createStyles() {
  return StyleSheet.create({
    card: {
      ...shape.card,
      overflow: "hidden",
      backgroundColor: native.groupedCell,
    },
    row: {
      ...shape.row,
      paddingVertical: 14,
      flexDirection: "row",
      alignItems: "center",
      gap: GAP,
    },
    separator: {
      height: StyleSheet.hairlineWidth * 2,
      marginStart: shape.row.paddingHorizontal,
      backgroundColor: native.separator,
    },
    separatorBesideMark: { marginStart: shape.row.paddingHorizontal + MARK + GAP },
    separatorBesideTile: { marginStart: shape.row.paddingHorizontal + shape.tile.width + GAP },
    tile: { ...shape.tile, backgroundColor: native.fillPressed },
    leading: {
      width: MARK,
      height: MARK,
      borderRadius: MARK / 2,
      backgroundColor: native.fillPressed,
    },
    lines: { flex: 1, gap: 8 },
    line: { height: 12, borderRadius: 6, backgroundColor: native.fillPressed },
    detail: { height: 10, opacity: 0.6 },
  });
}
