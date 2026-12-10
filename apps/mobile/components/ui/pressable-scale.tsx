import type { Ref } from "react";
import type { PressableInstance, PressableProps, StyleProp, ViewStyle } from "react-native";
import { Pressable } from "react-native";
import { dimOnPress } from "../../lib/appearance/press";

export type PressableScaleProps = Omit<PressableProps, "style" | "ref"> & {
  /** A plain style: the press feedback owns the transform, so leave `transform` out of it. */
  style?: StyleProp<ViewStyle>;
  /** A light tap on press, for sending, toggling and opening the drawer. */
  haptic?: boolean;
  ref?: Ref<PressableInstance>;
};

/**
 * A card, pill or circle that shrinks a little under the finger and springs back. On iOS and
 * Android `pressable-scale.native.tsx` draws it with Reanimated; elsewhere (web, and Vitest,
 * which cannot load Reanimated) the target dims instead, as it does with Reduce Motion on.
 */
export function PressableScale({ style, haptic: _haptic, ...props }: PressableScaleProps) {
  return <Pressable {...props} style={dimOnPress(style)} />;
}
