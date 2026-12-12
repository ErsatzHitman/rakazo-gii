import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { useState } from "react";
import type { LayoutChangeEvent, StyleProp, ViewStyle } from "react-native";
import { ActivityIndicator, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, useReducedMotion } from "react-native-reanimated";
import { motion, riseIn } from "../../lib/appearance/motion";
import { iconSize, shape } from "../../lib/appearance/shape";
import { usePaneWidth } from "../../lib/layout/pane-layout";
import { native, useThemedStyles } from "../../lib/native/native";
import { NativeActionButton } from "../native/native-action-button";
import { NativeSymbol } from "../native/native-symbol";
import type { RowSymbol } from "./row-accessories";

type StateAction = { label: string; onPress: () => void; busy?: boolean };

type StateProps = {
  /** The mark above the title. Leave it out for a state that sits inside a busy screen. */
  symbol?: RowSymbol;
  title: string;
  /** One more line, only when the title cannot say what to do next. */
  detail?: string;
  action?: StateAction;
  /** Sits in the flow of a list instead of filling and centring in the screen. */
  inline?: boolean;
  alert?: boolean;
  style?: StyleProp<ViewStyle>;
};

/** Give an empty screen a title and one next step. A section leaves room for its neighbours. */
export function EmptyState({ symbol, title, detail, action, inline, alert, style }: StateProps) {
  const styles = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  const { frame, compact } = useStateLayout(inline);
  return (
    <Animated.View entering={riseIn(reducedMotion)} style={[frame, style]}>
      {symbol ? (
        <View style={compact ? undefined : styles.mark}>
          <NativeSymbol
            {...symbol}
            size={compact ? iconSize.row : 34}
            color={compact ? native.secondaryLabel : native.label}
            weight="regular"
          />
        </View>
      ) : null}
      <View style={styles.copy}>
        <Text
          accessibilityRole={alert ? "alert" : inline ? undefined : "header"}
          style={[
            styles.title,
            inline ? typeScale.cardTitle : compact || alert ? typeScale.headline : typeScale.title,
          ]}
        >
          {title}
        </Text>
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      </View>
      {action ? (
        <NativeActionButton
          busy={action.busy}
          fill={false}
          label={action.label}
          onPress={action.onPress}
          prominence={inline ? "secondary" : "primary"}
          size={compact ? "bar" : "default"}
          style={styles.action}
        />
      ) : null}
    </Animated.View>
  );
}

/** A first load that failed, with the way to try it again. */
export function ErrorState({
  message,
  onRetry,
  inline,
  style,
}: {
  message: string;
  onRetry?: () => void;
  inline?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { t } = useLingui();
  return (
    <EmptyState
      alert
      symbol={{ ios: "exclamationmark.triangle", android: "alert-circle-outline" }}
      title={message}
      action={onRetry ? { label: t`Retry`, onPress: onRetry } : undefined}
      inline={inline}
      style={style}
    />
  );
}

/**
 * A first load with nothing to show yet. The spinner waits a moment before it appears, so a
 * fast load never flashes one.
 */
export function LoadingState({
  accessibilityLabel,
  inline,
  style,
}: {
  accessibilityLabel?: string;
  inline?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const { frame } = useStateLayout(inline);
  const reducedMotion = useReducedMotion();
  const label = accessibilityLabel ?? t`Loading`;
  return (
    <View style={[frame, style]}>
      <Animated.View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={label}
        entering={
          reducedMotion
            ? undefined
            : FadeIn.delay(motion.duration.enter).duration(motion.duration.quick)
        }
      >
        {reducedMotion ? (
          <Text accessible={false} style={styles.detail}>
            {label}
          </Text>
        ) : (
          <ActivityIndicator accessible={false} color={native.secondaryLabel} />
        )}
      </Animated.View>
    </View>
  );
}

/**
 * Pass `when={false}` for cached content, which should not move.
 */
export function Reveal({
  when = true,
  style,
  onLayout,
  children,
}: {
  when?: boolean;
  style?: StyleProp<ViewStyle>;
  onLayout?: (event: LayoutChangeEvent) => void;
  children: ReactNode;
}) {
  const reducedMotion = useReducedMotion();
  if (!when)
    return (
      <View onLayout={onLayout} style={style}>
        {children}
      </View>
    );
  return (
    <Animated.View onLayout={onLayout} entering={riseIn(reducedMotion)} style={style}>
      {children}
    </Animated.View>
  );
}

/**
 * Whether the screen opened before its data was ready. Data that replaces a loading state is
 * revealed; data that was cached when the screen opened is simply there.
 */
export function useLoadedLate(ready: boolean): boolean {
  const [late] = useState(!ready);
  return late;
}

// A screen takes its loading rows from here too, so its test replaces one module.
export { SkeletonList } from "./skeleton";

// Scroll views offer no height to centre in. Bound the space above the message on a tall tablet,
// and leave the action in reach in landscape or when the keyboard shortens the window.
function useStateLayout(inline?: boolean) {
  const { height } = useWindowDimensions();
  const compact = inline || height < 480;
  const narrow = usePaneWidth() < 360;
  const frame: ViewStyle = {
    alignItems: "center",
    justifyContent: "center",
    minHeight: inline ? undefined : Math.min(540, height * 0.62),
    gap: compact ? 10 : 20,
    paddingHorizontal: narrow || inline ? shape.row.paddingHorizontal : 24,
    paddingVertical: compact ? 16 : 24,
  };
  return { compact, frame };
}

function createStyles() {
  return StyleSheet.create({
    mark: {
      ...shape.card,
      width: shape.circleLarge.width,
      height: shape.circleLarge.height,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: native.groupedCell,
    },
    copy: { alignItems: "center", gap: 8, maxWidth: 360 },
    title: { color: native.label, textAlign: "center" },
    detail: { color: native.secondaryLabel, ...typeScale.secondary, textAlign: "center" },
    // The button aligns itself to the start by default.
    action: { alignSelf: "center", maxWidth: "100%" },
  });
}
