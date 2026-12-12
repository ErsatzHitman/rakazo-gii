import { touchTarget } from "@rakazo/ui-tokens/layout";
import type { ComponentProps } from "react";
import { useRef } from "react";
import { useWindowDimensions, View } from "react-native";
import { useMobileTokens } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";
import { PressableScale } from "../ui/pressable-scale";

function circleStyle(size: number) {
  return {
    width: size,
    height: size,
    borderRadius: size / 2,
    alignItems: "center",
    justifyContent: "center",
  } as const;
}

/**
 * The primary action contrasts with the inverted field. Smaller visual controls retain a
 * full native touch target.
 */
export function ComposerCircleButton({
  label,
  ios,
  android,
  glyphSize = 18,
  size,
  tone = "tool",
  disabled,
  haptic,
  onPress,
}: {
  label: string;
  ios: string;
  android: ComponentProps<typeof NativeSymbol>["android"];
  glyphSize?: number;
  /** The circle's diameter; the touch target stays 44 points either way. */
  size?: 28 | 36;
  tone?: "ink" | "tool" | "plain";
  disabled?: boolean;
  haptic?: boolean;
  onPress: () => void;
}) {
  const tokens = useMobileTokens();
  const touchedAction = useRef<string | null>(null);
  const { width } = useWindowDimensions();
  const circle = circleStyle(size ?? (width >= 640 ? 36 : touchTarget));
  const glyph = (
    <NativeSymbol
      ios={ios}
      android={android}
      size={glyphSize}
      color={tone === "ink" ? tokens.composer : tokens.composerForeground}
    />
  );
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      haptic={haptic}
      onTouchStart={() => {
        touchedAction.current = label;
      }}
      onPress={({ nativeEvent }) => {
        // Stop can become Send under a finger. Accessibility clicks have no touch sequence.
        if (nativeEvent.touches && touchedAction.current !== label) return;
        onPress();
      }}
      style={{ ...circleStyle(touchTarget), opacity: disabled ? 0.45 : 1 }}
    >
      <View
        style={[
          circle,
          tone !== "plain" && {
            backgroundColor: tone === "ink" ? tokens.composerForeground : tokens.composerHover,
          },
        ]}
      >
        {glyph}
      </View>
    </PressableScale>
  );
}
