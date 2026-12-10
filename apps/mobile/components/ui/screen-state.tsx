import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import type { ComponentProps, ReactNode } from "react";
import { useState } from "react";
import type { LayoutChangeEvent, StyleProp, ViewStyle } from "react-native";
import { ActivityIndicator, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, useReducedMotion } from "react-native-reanimated";
import { mobileTokens } from "../../lib/appearance/appearance";
import { motion, riseIn } from "../../lib/appearance/motion";
import { shape } from "../../lib/appearance/shape";
import { native, useThemedStyles } from "../../lib/native/native";
import { NativeActionButton } from "../native/native-action-button";
import { NativeSymbol } from "../native/native-symbol";

type Symbol = Pick<ComponentProps<typeof NativeSymbol>, "ios" | "android">;

type StateAction = { label: string; onPress: () => void; busy?: boolean };

type StateProps = {
  /** The mark above the title. Leave it out for a state that sits inside a busy screen. */
  symbol?: Symbol;
  title: string;
  /** One more line, only when the title cannot say what to do next. */
  detail?: string;
  action?: StateAction;
  /** Sits in the flow of a list instead of filling and centring in the screen. */
  inline?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
};

/**
 * What a screen shows when it has nothing to list: a quiet mark in a muted circle, what belongs
 * here, and the one ink pill that adds it. Every screen uses this, so an empty list looks the
 * same everywhere.
 */
export function EmptyState({ symbol, title, detail, action, inline, style, children }: StateProps) {
  const styles = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  const fill = useFillStyle();
  return (
    <Animated.View entering={riseIn(reducedMotion)} style={[inline ? styles.inline : fill, style]}>
      {symbol ? (
        <View style={styles.mark}>
          <View style={styles.markGlyph}>
            <NativeSymbol {...symbol} size={30} color={native.label} weight="light" />
          </View>
        </View>
      ) : null}
      <View style={styles.copy}>
        <Text style={styles.title}>{title}</Text>
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      </View>
      {children}
      {action ? (
        <NativeActionButton
          busy={action.busy}
          fill={false}
          label={action.label}
          onPress={action.onPress}
          prominence="primary"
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
    <View accessibilityRole="alert">
      <EmptyState
        symbol={{ ios: "exclamationmark.triangle", android: "alert-circle-outline" }}
        title={message}
        action={onRetry ? { label: t`Retry`, onPress: onRetry } : undefined}
        inline={inline}
        style={style}
      />
    </View>
  );
}

/**
 * A first load with nothing to show yet. The spinner waits a moment before it appears, so a
 * fast load never flashes one.
 */
export function LoadingState({
  inline,
  style,
}: {
  inline?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const themed = useThemedStyles(createStyles);
  const fill = useFillStyle();
  return (
    <View style={[inline ? themed.inline : fill, style]}>
      <Animated.View entering={FadeIn.delay(250).duration(motion.duration.enter)}>
        <ActivityIndicator color={native.secondaryLabel} />
      </Animated.View>
    </View>
  );
}

/**
 * Content arriving on a screen: it rises a little and fades in, or only fades with Reduce
 * Motion. Pass `when={false}` for content that was already there, which should not move.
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

/**
 * A state that is the whole screen sits in the upper half of the window, at the same height
 * whether its parent is a plain view or a scroll view, which gives its content no height to
 * centre in.
 */
function useFillStyle() {
  const themed = useThemedStyles(createStyles);
  const { height } = useWindowDimensions();
  return [themed.fill, { minHeight: height / 2 }];
}

function createStyles() {
  const column = { alignItems: "center", gap: 16, paddingHorizontal: 32 } as const;
  return StyleSheet.create({
    fill: { ...column, justifyContent: "center" },
    inline: { ...column, paddingVertical: 48 },
    mark: {
      ...shape.circleLarge,
      marginBottom: 4,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mobileTokens().glassFill,
    },
    // Ink at 70% reads as a quiet mark; the platform label colour cannot take an alpha.
    markGlyph: { opacity: 0.7 },
    copy: { alignItems: "center", gap: 6, maxWidth: 320 },
    title: { color: native.label, ...typeScale.headline, textAlign: "center" },
    detail: { color: native.secondaryLabel, ...typeScale.secondary, textAlign: "center" },
    // The button aligns itself to the start by default.
    action: { alignSelf: "center", marginTop: 8 },
  });
}
