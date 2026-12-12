import { Button, Host, HStack, Label, ProgressView, Text } from "@expo/ui/swift-ui";
import {
  accessibilityAddTraits,
  accessibilityHidden,
  accessibilityLabel as accessibilityName,
  accessibilityRemoveTraits,
  accessibilityValue,
  buttonBorderShape,
  buttonStyle,
  controlSize,
  disabled as disable,
  font,
  foregroundStyle,
  frame,
  labelStyle,
  padding,
  progressViewStyle,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useContext } from "react";
import { StyleSheet, View } from "react-native";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native/native";
import { actionPressHandler } from "../../lib/native/native-control-actions";
import type { ActionProminence, NativeActionButtonProps } from "../../lib/native/native-controls";
import {
  ActionProgressContext,
  actionFills,
  actionProminence,
  iosAtLeast,
} from "../../lib/native/native-controls";

/** SwiftUI button. Glass styles need iOS 26; older iOS uses the bordered system styles. */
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
  const scheme = useResolvedAppearance();
  const progress = useContext(ActionProgressContext);
  const progressLabel = busy ? (busyLabel ?? progress.working) : undefined;
  const inactive = disabled || busy;
  const press = actionPressHandler(inactive, onPress);
  const stretches = actionFills(prominence, fill);
  const small = size === "compact";
  const effectiveProminence = actionProminence(prominence, selected);
  const role = prominence === "destructive" ? "destructive" : "default";
  // The prominent styles draw a white label, which disappears on the light dark-mode primary.
  const filled = (busy || !disabled) && effectiveProminence === "primary";
  const ownLabel = stretches || filled || variant !== undefined;
  const measuredWidth = StyleSheet.flatten(style)?.width;
  const labelModifiers = variant
    ? [
        font({ textStyle: "callout", weight: "medium" }),
        foregroundStyle(prominence === "destructive" ? tokens.destructive : tokens.link),
        padding({ horizontal: 0, vertical: 8 }),
        ...(stretches
          ? [
              typeof measuredWidth === "number"
                ? frame({ width: measuredWidth })
                : frame({ maxWidth: Infinity }),
            ]
          : []),
        // The destructive text action (Disconnect) keeps a 44pt target.
        ...(prominence === "destructive" ? [frame({ minHeight: 44 })] : []),
      ]
    : [
        ...(stretches ? [frame({ maxWidth: Infinity, ...(small ? { minHeight: 16 } : {}) })] : []),
        ...(filled ? [foregroundStyle(tokens.primaryForeground)] : []),
      ];
  // Destructive buttons use the prominent style, which fills with the tint under a white
  // label; the text-red `destructive` is too pale for that in dark mode.
  const color =
    effectiveProminence === "destructive"
      ? variant
        ? tokens.destructive
        : tokens.destructiveFill
      : effectiveProminence === "primary"
        ? tokens.primary
        : undefined;
  const button = (
    <Host
      // Expo UI reads matchContents only on mount. Wrapping changes which axis Yoga owns.
      key={stretches ? "fill" : "intrinsic"}
      colorScheme={scheme}
      ignoreSafeArea="container"
      matchContents={stretches ? { vertical: true } : true}
      style={[
        stretches
          ? { alignSelf: "stretch", minHeight: small ? undefined : 48 }
          : { alignSelf: small || variant ? "center" : "flex-start" },
        style,
      ]}
    >
      <Button
        label={busy || ownLabel ? undefined : (label ?? accessibilityLabel)}
        systemImage={icon?.ios as never}
        onPress={press}
        role={role}
        modifiers={[
          ...(accessibilityActions?.length ? [accessibilityHidden(true)] : []),
          buttonStyle(variant ? "plain" : swiftStyle(effectiveProminence)),
          // Buttons are pills, as on Android; iOS 26 glass is already one, older bordered styles round.
          ...(variant ? [] : [buttonBorderShape("capsule")]),
          controlSize(
            small ? "small" : stretches ? "large" : prominence === "quiet" ? "small" : "regular",
          ),
          ...(small ? [font({ size: 14 })] : []),
          ...(icon && !label ? [labelStyle("iconOnly")] : []),
          ...(selected === undefined
            ? []
            : [
                selected
                  ? accessibilityAddTraits(["isSelected"])
                  : accessibilityRemoveTraits(["isSelected"]),
              ]),
          ...(!variant && prominence === "quiet"
            ? [font({ size: 15 }), foregroundStyle(tokens.mutedForeground)]
            : []),
          disable(inactive),
          ...(color ? [tint(color)] : []),
          ...(variant || busy || (accessibilityLabel && accessibilityLabel !== label)
            ? [accessibilityName(accessibilityLabel ?? label ?? "")]
            : []),
          ...(progressLabel ? [accessibilityValue(progressLabel)] : []),
        ]}
      >
        {busy ? (
          <HStack spacing={8} modifiers={labelModifiers}>
            {!progress.reducedMotion ? (
              <ProgressView modifiers={[progressViewStyle("circular")]} />
            ) : null}
            <Text>{progressLabel ?? label ?? accessibilityLabel}</Text>
          </HStack>
        ) : ownLabel && icon ? (
          <Label
            title={label ?? accessibilityLabel}
            systemImage={icon.ios as never}
            modifiers={labelModifiers}
          />
        ) : ownLabel ? (
          <Text modifiers={labelModifiers}>{label}</Text>
        ) : undefined}
      </Button>
    </Host>
  );
  // Expo UI does not expose SwiftUI custom accessibility actions. Give the native
  // control one React Native accessibility element with the same activation and menu.
  return accessibilityActions?.length ? (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityValue={progressLabel ? { text: progressLabel } : undefined}
      accessibilityState={{
        disabled: inactive,
        ...(busy && { busy }),
        ...(selected === undefined ? {} : { selected }),
      }}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={onAccessibilityAction}
      onAccessibilityTap={press}
    >
      {button}
    </View>
  ) : (
    button
  );
}

function swiftStyle(prominence: ActionProminence) {
  const glass = iosAtLeast(26);
  if (prominence === "primary" || prominence === "destructive") {
    return glass ? "glassProminent" : "borderedProminent";
  }
  if (prominence === "quiet") return "plain";
  if (prominence === "plain") return glass ? "glass" : "plain";
  return glass ? "glass" : "bordered";
}
