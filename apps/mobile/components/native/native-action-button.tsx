import { typeScale } from "@rakazo/ui-tokens";
import type { ViewStyle } from "react-native";
import { ActivityIndicator, Platform, Text, View } from "react-native";
import type { mobileTokens } from "../../lib/appearance/appearance";
import { androidRipple, withAlpha } from "../../lib/appearance/ripple";
import { shape } from "../../lib/appearance/shape";
import { native, useMobileTokens } from "../../lib/native/native";
import { actionPressHandler } from "../../lib/native/native-control-actions";
import type { ActionProminence, NativeActionButtonProps } from "../../lib/native/native-controls";
import {
  actionAccessibilityState,
  actionFills,
  actionProminence,
} from "../../lib/native/native-controls";
import { PressableScale } from "../ui/pressable-scale";
import { NativeSymbol } from "./native-symbol";

/** Height of a pill in the top app bar, the same as a header circle. */
const BAR_HEIGHT = shape.circle.height;

/**
 * Android (and non-iOS) form buttons: the primary is a 52pt ink pill, secondary and destructive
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
  prominence = "primary",
  variant,
  fill,
  style,
  size = "default",
  icon,
  selected,
}: NativeActionButtonProps) {
  const tokens = useMobileTokens();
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
        label: prominence === "destructive" ? tokens.destructive : tokens.foreground,
      }
    : buttonColors(effectiveProminence, stretches, tokens);
  // A disabled ink or red fill turns into a quiet muted pill, so it reads as unavailable
  // without fading; a busy one keeps full strength.
  const mutedFill =
    disabled &&
    !busy &&
    (colors.background === tokens.primary || colors.background === tokens.destructiveFill);
  const look = mutedFill ? { background: tokens.secondary, label: tokens.mutedForeground } : colors;
  const frame: ViewStyle = text
    ? {
        // The destructive text action (Disconnect) keeps a 44pt target.
        minHeight: prominence === "destructive" ? 44 : undefined,
        paddingHorizontal: 0,
        paddingVertical: 8,
      }
    : small
      ? { paddingHorizontal: 10, paddingVertical: 6, borderRadius: shape.pill.borderRadius }
      : compact
        ? { paddingHorizontal: 0, paddingVertical: 8 }
        : bar
          ? {
              minHeight: BAR_HEIGHT,
              paddingHorizontal: 16,
              paddingVertical: 8,
              borderRadius: BAR_HEIGHT / 2,
            }
          : { ...shape.button, paddingHorizontal: 22, paddingVertical: 12 };
  const labelStyle = text
    ? { fontSize: 16, fontWeight: "500" as const }
    : small
      ? { ...typeScale.label, fontWeight: "600" as const }
      : prominence === "quiet"
        ? { fontSize: 15, fontWeight: "400" as const }
        : prominence === "plain"
          ? { fontSize: 17, fontWeight: "400" as const }
          : bar
            ? { fontSize: 15, fontWeight: "600" as const }
            : { ...typeScale.cardTitle };
  const content = (
    <>
      {icon ? (
        <NativeSymbol {...icon} size={icon.size ?? (small ? 16 : 18)} color={look.label} />
      ) : null}
      {label ? (
        <Text style={{ color: look.label, flexShrink: 1, textAlign: "center", ...labelStyle }}>
          {label}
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
      accessibilityState={busy ? { ...state, busy } : state}
      disabled={inactive}
      hitSlop={compact || small ? 8 : undefined}
      android_ripple={androidRipple(withAlpha(look.label, 0.2))}
      onPress={press}
      style={[
        {
          flexDirection: "row",
          gap: icon && label ? 6 : undefined,
          alignItems: "center",
          justifyContent: "center",
          alignSelf: stretches ? "stretch" : small || text ? "center" : "flex-start",
          backgroundColor: look.background,
          borderWidth: 0,
          // Busy keeps full strength: the spinner already says the button is working.
          opacity: disabled && !mutedFill ? 0.4 : 1,
          ...frame,
        },
        style,
        Platform.OS === "android" && { overflow: "hidden" },
      ]}
    >
      {busy ? (
        <>
          {/* The hidden label keeps the button's width while the spinner sits over it. */}
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={{ flexDirection: "row", gap: icon && label ? 6 : undefined, opacity: 0 }}>
              {content}
            </View>
          </View>
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: 0,
              right: 0,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <ActivityIndicator color={look.label} />
          </View>
        </>
      ) : (
        content
      )}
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
