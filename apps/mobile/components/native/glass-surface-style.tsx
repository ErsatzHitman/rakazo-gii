import type { ColorTokens } from "@rakazo/ui-tokens";
import { mobileLightTokens } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { View } from "react-native";
import { floatingShadow } from "../../lib/appearance/elevation";
import { useMobileTokens } from "../../lib/native/native";

/** The hairline around a glass fallback, in points. */
const GLASS_STROKE_WIDTH = 0.5;

/**
 * How a floating glass control looks where Liquid Glass is unavailable (Android, iOS before 26):
 * the glass fill, a hairline in the glass stroke, and in light mode the soft floating shadow that
 * keeps a white control visible on the white canvas. Pass the mobile palette the screen reads.
 */
export function glassFallbackStyle(tokens: ColorTokens): ViewStyle {
  return {
    backgroundColor: tokens.glassFill,
    borderWidth: GLASS_STROKE_WIDTH,
    borderColor: tokens.glassStroke,
    // The palette is one of the two mobile palettes, so it names its own appearance.
    ...floatingShadow(tokens === mobileLightTokens ? "light" : "dark"),
  };
}

/** The glass fallback in the current appearance, for a `GlassSurface` fallback or any floating view. */
export function useGlassFallbackStyle(): ViewStyle {
  return glassFallbackStyle(useMobileTokens());
}

/** A `GlassSurface` given no fallback of its own draws the floating glass look. */
export function GlassFallbackView({
  style,
  children,
}: {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  return <View style={[style, useGlassFallbackStyle()]}>{children}</View>;
}
