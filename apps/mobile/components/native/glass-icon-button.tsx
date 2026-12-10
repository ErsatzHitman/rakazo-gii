import type { ComponentProps, Ref } from "react";
import type {
  ColorValue,
  PressableInstance,
  PressableProps,
  StyleProp,
  ViewStyle,
} from "react-native";
import { iconSize as iconSizes, shape } from "../../lib/appearance/shape";
import { useMobileTokens } from "../../lib/native/native";
import { PressableScale } from "../ui/pressable-scale";
import { GlassSurface } from "./glass-surface";
import { glassFallbackStyle } from "./glass-surface-style";
import { NativeSymbol } from "./native-symbol";

/** A floating circle: back, close, a header action. A compact one is `shape.circleCompact`. */
export const GLASS_BUTTON_SIZE = shape.circle.width;

/**
 * Round icon button on Liquid Glass (iOS 26). Elsewhere it draws the floating glass fallback (glass
 * fill, hairline, the light-mode shadow) unless `fallbackStyle` gives it a look of its own. It
 * shrinks a little under the finger; a selected toggle fills with the primary token.
 */
export function GlassIconButton({
  ref,
  testID,
  accessibilityActions,
  accessibilityLabel,
  onAccessibilityAction,
  onPress,
  ios,
  android,
  size = GLASS_BUTTON_SIZE,
  iconSize,
  color,
  tint,
  selected,
  disabled,
  haptic,
  fallbackStyle,
}: Pick<PressableProps, "accessibilityActions" | "onAccessibilityAction"> & {
  ref?: Ref<PressableInstance>;
  testID?: string;
  accessibilityLabel: string;
  onPress: () => void;
  ios: string;
  android: ComponentProps<typeof NativeSymbol>["android"];
  /** 44 floats on the canvas or in a header; 36 sits inside a card, a bar or the composer. */
  size?: number;
  iconSize?: number;
  color?: ColorValue;
  tint?: string;
  selected?: boolean;
  disabled?: boolean;
  /** A light tap on press, for toggles and opening the drawer. */
  haptic?: boolean;
  /** Replaces the glass fallback where Liquid Glass is unavailable. */
  fallbackStyle?: StyleProp<ViewStyle>;
}) {
  const tokens = useMobileTokens();
  const radius = size / 2;
  const iconColor = selected ? tokens.primaryForeground : (color ?? tokens.foreground);
  const glyph =
    iconSize ?? (size >= GLASS_BUTTON_SIZE ? iconSizes.circle : Math.round(size * 0.47));
  return (
    <PressableScale
      ref={ref}
      testID={testID}
      accessibilityActions={accessibilityActions}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onAccessibilityAction={onAccessibilityAction}
      accessibilityState={
        selected === undefined && disabled === undefined ? undefined : { selected, disabled }
      }
      disabled={disabled}
      haptic={haptic}
      // A small button still gets the 44-point tap target platforms recommend.
      hitSlop={Math.max(4, (GLASS_BUTTON_SIZE - size) / 2)}
      onPress={onPress}
      style={{ width: size, height: size, opacity: disabled ? 0.45 : 1 }}
    >
      <GlassSurface
        shape="circle"
        tint={selected ? tokens.primary : tint}
        style={{
          flex: 1,
          borderRadius: radius,
          alignItems: "center",
          justifyContent: "center",
        }}
        fallbackStyle={
          fallbackStyle === undefined
            ? [
                { borderRadius: radius },
                glassFallbackStyle(tokens),
                selected && { backgroundColor: tokens.primary, borderColor: tokens.primary },
              ]
            : [
                { borderRadius: radius },
                fallbackStyle,
                selected && { backgroundColor: tokens.primary },
              ]
        }
      >
        <NativeSymbol ios={ios} android={android} size={glyph} color={iconColor} />
      </GlassSurface>
    </PressableScale>
  );
}
