import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { View } from "react-native";
import { GlassFallbackView } from "./glass-surface-style";

export type GlassSurfaceProps = {
  shape?: "capsule" | "circle" | "roundedRectangle";
  /** Corner radius for `roundedRectangle`. */
  cornerRadius?: number;
  /** Glass tint, e.g. for a selected or primary control. */
  tint?: string;
  style?: StyleProp<ViewStyle>;
  /**
   * Applied where Liquid Glass is unavailable (Android, iOS before 26). Left out, the surface
   * draws the floating glass fallback: glass fill, hairline stroke and the light-mode shadow.
   */
  fallbackStyle?: StyleProp<ViewStyle>;
  children?: ReactNode;
};

/** Android and older iOS draw the fallback fill; iOS 26 renders Liquid Glass. */
export function GlassSurface({ style, fallbackStyle, children }: GlassSurfaceProps) {
  if (fallbackStyle === undefined)
    return <GlassFallbackView style={style}>{children}</GlassFallbackView>;
  return <View style={[style, fallbackStyle]}>{children}</View>;
}
