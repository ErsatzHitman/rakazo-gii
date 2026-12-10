import { botLookState } from "@rakazo/core";
import type { ReactNode } from "react";
import { View } from "react-native";
import { translucentColor } from "../../lib/appearance/color";
import { useResolvedAppearance } from "../../lib/native/native";

/** How far each disc reaches past the avatar, and how strongly it carries the colour. */
const DISCS = [
  { scale: 1.6, dark: 0.03, light: 0.02 },
  { scale: 1.45, dark: 0.06, light: 0.04 },
  { scale: 1.3, dark: 0.1, light: 0.07 },
  { scale: 1.15, dark: 0.14, light: 0.1 },
] as const;

/**
 * A bot's avatar staged on a soft glow of its own colour: the one place besides the avatar where
 * a screen shows the bot's identity. Four discs fade outward, a little stronger on the dark canvas,
 * where the same tint reads weaker. Without a `color` (the bot is still loading) it keeps the
 * space and draws no glow, so the hue never flashes from a default to the real one.
 */
export function BotHalo({
  color,
  size,
  children,
}: {
  color?: string;
  /** The avatar's size; the halo reserves room for its outer disc around it. */
  size: number;
  children: ReactNode;
}) {
  const appearance = useResolvedAppearance();
  const outer = Math.round(size * DISCS[0].scale);
  const hue = color ? botLookState(color).color : null;
  return (
    <View style={{ width: outer, height: outer, alignItems: "center", justifyContent: "center" }}>
      {hue
        ? DISCS.map((disc) => {
            const diameter = Math.round(size * disc.scale);
            return (
              <View
                key={disc.scale}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                pointerEvents="none"
                style={{
                  position: "absolute",
                  width: diameter,
                  height: diameter,
                  borderRadius: diameter / 2,
                  backgroundColor: translucentColor(hue, disc[appearance]),
                }}
              />
            );
          })
        : null}
      {children}
    </View>
  );
}
