import type { ComponentProps } from "react";
import { View } from "react-native";
import { shape } from "../../lib/appearance/shape";
import { useMobileTokens } from "../../lib/native/native";
import { GlassSurface } from "../native/glass-surface";
import { NativeSymbol } from "../native/native-symbol";
import { PressableScale } from "../ui/pressable-scale";

const circle = {
  ...shape.circleCompact,
  alignItems: "center",
  justifyContent: "center",
} as const;

/**
 * A compact circle in the composer's tool row. `ink` is the one primary action (send, call,
 * stop), filled with the primary ink; `tool` sits on a soft grey well; `plain` is the glyph alone.
 */
export function ComposerCircleButton({
  label,
  ios,
  android,
  glyphSize = 18,
  tone = "tool",
  disabled,
  haptic,
  onPress,
}: {
  label: string;
  ios: string;
  android: ComponentProps<typeof NativeSymbol>["android"];
  glyphSize?: number;
  tone?: "ink" | "tool" | "plain";
  disabled?: boolean;
  haptic?: boolean;
  onPress: () => void;
}) {
  const tokens = useMobileTokens();
  const glyph = (
    <NativeSymbol
      ios={ios}
      android={android}
      size={glyphSize}
      color={tone === "ink" ? tokens.primaryForeground : tokens.foreground}
    />
  );
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      haptic={haptic}
      onPress={onPress}
      style={{ ...circle, ...shape.circle, opacity: disabled ? 0.45 : 1 }}
    >
      {tone === "ink" ? (
        <GlassSurface
          shape="circle"
          tint={tokens.primary}
          style={circle}
          fallbackStyle={{ backgroundColor: tokens.primary }}
        >
          {glyph}
        </GlassSurface>
      ) : (
        <View style={[circle, tone === "tool" && { backgroundColor: tokens.secondary }]}>
          {glyph}
        </View>
      )}
    </PressableScale>
  );
}
