import type { ResolvedAppearance } from "@rakazo/ui-tokens";
import { tokensForAppearance } from "@rakazo/ui-tokens";
import type { ViewStyle } from "react-native";

const flat: ViewStyle = {};
const lightFloating: ViewStyle = {
  shadowColor: tokensForAppearance("light").foreground,
  shadowOpacity: 0.08,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 4 },
  elevation: 3,
};

/**
 * The soft shadow a floating control (a glass circle, a pill, the composer) casts on the light
 * canvas, where its white fill would otherwise vanish. Dark mode lifts controls by their fill
 * alone, so it has none. iOS draws the shadow props; Android draws `elevation`, which needs the
 * view to have a background colour and also raises it above its siblings.
 */
export function floatingShadow(appearance: ResolvedAppearance): ViewStyle {
  return appearance === "light" ? lightFloating : flat;
}
