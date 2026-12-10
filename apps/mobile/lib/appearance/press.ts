import type { PressableStateCallbackType, StyleProp, ViewStyle } from "react-native";

const pressed: ViewStyle = { opacity: 0.6 };

/**
 * Press feedback for a custom tap target with no surface for a ripple or a row highlight (an
 * icon, a chip, a glass capsule, a text link): it dims under the finger. Pass the target's own
 * style; a disabled target is never pressed, so its own opacity stands.
 */
export function dimOnPress(style?: StyleProp<ViewStyle>) {
  return (state: PressableStateCallbackType): StyleProp<ViewStyle> =>
    state.pressed ? [style, pressed] : style;
}
