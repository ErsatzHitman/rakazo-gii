import { typeScale } from "@rakazo/ui-tokens";
import { useContext } from "react";
import type { ViewStyle } from "react-native";
import { ActivityIndicator, Platform, Text } from "react-native";
import type { mobileTokens } from "../../lib/appearance/appearance";
import { androidRipple, withAlpha } from "../../lib/appearance/ripple";
import { shape } from "../../lib/appearance/shape";
import { native, useMobileTokens } from "../../lib/native/native";
import { actionPressHandler } from "../../lib/native/native-control-actions";
import type { ActionProminence, NativeActionButtonProps } from "../../lib/native/native-controls";
import {
  ActionProgressContext,
  actionAccessibilityState,
  actionFills,
  actionProminence,
} from "../../lib/native/native-controls";
import { PressableScale } from "../ui/pressable-scale";
import { NativeSymbol } from "./native-symbol";

/** Height of a pill in the top app bar, the same as a header circle. */
const BAR_HEIGHT = shape.circle.height;

/**
 * Android (and non-iOS) form buttons: the primary is an action pill, secondary and destructive
 * are neutral pills (destructive with red text, filled red only when `fill` confirms it), and
 * quiet, plain and text actions read as text. iOS uses the SwiftUI button in the platform file.
 */
export function NativeActionButton({
  label,
  accessibilityLabel,
  accessibilityActions,
  onAccessibilityAction,
  onPress,
  disabled = false,
  busy = false,
  busyLabel,
  prominence = "primary",
  variant,
  fill,
  style,
  size = "default",
  icon,
  selected,
}: NativeActionButtonProps) {
  const tokens = useMobileTokens();
  const progress = useContext(ActionProgressContext);
  const title = busy ? (busyLabel ?? progress.working ?? label ?? accessibilityLabel) : label;
  const inactive = disabled || busy;
  const press = actionPressHandler(inactive, onPress);
  const state = actionAccessibilityState(inactive, selected);
  const stretches = actionFills(prominence, fill);
  const small = size === "compact";
  const bar = size === "bar";
  const effectiveProminence = actionProminence(prominence, selected);
  const compact = prominence === "plain" || prominence === "quiet";
  const text = variant === "text";
  const colors = text
    ? {
        background: "transparent",
        label: prominence === "destructive" ? tokens.destructive : tokens.link,
      }
    : buttonColors(effectiveProminence, stretches, tokens);
  // A disabled action or red fill turns into a quiet muted pill, so it reads as unavailable
  // without fading; a busy one keeps full strength.
  const mutedFill =
    disabled &&
    !busy &&
    (colors.background === tokens.primary || colors.background === tokens.destructiveFill);
  const look = mutedFill ? { background: tokens.secondary, label: tokens.mutedForeground } : colors;
  const frame: ViewStyle = text
    ? {
        minHeight: shape.circle.height,
        paddingHorizontal: 0,
        paddingVertical: 8,
      }
    : small
      ? { paddingHorizontal: 12, paddingVertical: 6, borderRadius: shape.pill.borderRadius }
      : compact
        ? { paddingHorizontal: 0, paddingVertical: 8 }
        : bar
          ? {
              minHeight: BAR_HEIGHT,
              paddingHorizontal: 16,
              paddingVertical: 8,
              borderRadius: shape.pill.borderRadius,
            }
          : { ...shape.button, paddingHorizontal: 20, paddingVertical: 12 };
  const labelStyle = text
    ? { fontSize: 16, fontWeight: "500" as const }
    : small
      ? { ...typeScale.label, fontWeight: "600" as const }
      : prominence === "quiet"
        ? { fontSize: 15, fontWeight: "400" as const }
        : prominence === "plain"
          ? { fontSize: 17, fontWeight: "400" as const }
          : bar
            ? { fontSize: 16, fontWeight: "600" as const }
            : { ...typeScale.cardTitle };
  const content = (
    <>
      {busy ? (
        progress.reducedMotion ? null : (
          <ActivityIndicator accessible={false} size="small" color={look.label} />
        )
      ) : icon ? (
        <NativeSymbol {...icon} size={icon.size ?? (small ? 16 : 18)} color={look.label} />
      ) : null}
      {title ? (
        <Text style={{ color: look.label, flexShrink: 1, textAlign: "center", ...labelStyle }}>
          {title}
        </Text>
      ) : null}
    </>
  );
  return (
    <PressableScale
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={onAccessibilityAction}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      // Android only refreshes the busy announcement when the key is present.
      accessibilityState={{ ...state, busy }}
      disabled={inactive}
      hitSlop={compact || small ? 8 : undefined}
      android_ripple={androidRipple(withAlpha(look.label, 0.2))}
      onPress={press}
      style={[
        {
          minWidth: shape.circle.width,
          flexDirection: "row",
          gap: 8,
          alignItems: "center",
          justifyContent: "center",
          alignSelf: stretches ? "stretch" : small || text ? "center" : "flex-start",
          backgroundColor: look.background,
          borderWidth: 0,
          // Busy keeps full strength: the spinner already says the button is working.
          opacity: disabled && !busy && !mutedFill ? 0.5 : 1,
          ...frame,
        },
        style,
        Platform.OS === "android" && { overflow: "hidden" },
      ]}
    >
      {content}
    </PressableScale>
  );
}

function buttonColors(
  prominence: ActionProminence,
  fill: boolean,
  tokens: ReturnType<typeof mobileTokens>,
) {
  if (prominence === "primary") {
    return { background: tokens.primary, label: tokens.primaryForeground };
  }
  // Red at rest only when the button is the confirming step; otherwise a neutral pill.
  if (prominence === "destructive" && fill) {
    return { background: tokens.destructiveFill, label: tokens.destructiveForeground };
  }
  if (prominence === "destructive") {
    return { background: tokens.secondary, label: tokens.destructive };
  }
  if (prominence === "secondary") {
    return { background: tokens.secondary, label: native.label };
  }
  if (prominence === "quiet") {
    return { background: "transparent" as const, label: tokens.mutedForeground };
  }
  return { background: "transparent" as const, label: native.label };
}
