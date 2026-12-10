import { useState } from "react";
import type { GestureResponderEvent, ViewStyle } from "react-native";
import { Pressable } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { motion } from "../../lib/appearance/motion";
import { hapticImpact } from "../../lib/native/haptics";
import type { PressableScaleProps } from "./pressable-scale";

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
// The same dim as `dimOnPress`, for Reduce Motion.
const dimmed: ViewStyle = { opacity: 0.6 };

/**
 * A card, pill or circle that shrinks to `motion.pressScale` under the finger and springs back.
 * The scale runs on the UI thread; with Reduce Motion on, the target dims instead.
 */
export function PressableScale({
  style,
  haptic = false,
  onPress,
  onPressIn,
  onPressOut,
  ...props
}: PressableScaleProps) {
  const reducedMotion = useReducedMotion();
  const [pressed, setPressed] = useState(false);
  const scale = useSharedValue(1);
  const scaled = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  return (
    <AnimatedPressable
      {...props}
      onPressIn={(event: GestureResponderEvent) => {
        if (reducedMotion) setPressed(true);
        else {
          scale.set(
            withTiming(motion.pressScale, {
              duration: motion.duration.press,
              easing: motion.easing.out,
            }),
          );
        }
        onPressIn?.(event);
      }}
      onPressOut={(event: GestureResponderEvent) => {
        if (reducedMotion) setPressed(false);
        else scale.set(withSpring(1, motion.spring.snappy));
        onPressOut?.(event);
      }}
      onPress={(event: GestureResponderEvent) => {
        if (haptic) hapticImpact();
        onPress?.(event);
      }}
      style={[style, reducedMotion ? pressed && dimmed : scaled]}
    />
  );
}
