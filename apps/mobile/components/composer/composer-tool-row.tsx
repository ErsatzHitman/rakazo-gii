import type { ReactNode } from "react";
import { useState } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, { FadeIn, FadeInDown, useReducedMotion } from "react-native-reanimated";
import { motion } from "../../lib/appearance/motion";

/**
 * The composer's controls after the attach button: the model, dictation and send, or the
 * recording controls while it dictates. When the set changes, the new one fades up into place;
 * the set a composer opens with does not animate.
 */
export function ComposerToolRow({
  mode,
  style,
  children,
}: {
  mode: string;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const reducedMotion = useReducedMotion();
  const [first] = useState(mode);
  const [switched, setSwitched] = useState(false);
  if (mode !== first && !switched) setSwitched(true);
  return (
    <Animated.View
      key={mode}
      style={style}
      entering={
        !switched
          ? undefined
          : reducedMotion
            ? FadeIn.duration(motion.duration.quick)
            : FadeInDown.duration(motion.duration.quick)
                .easing(motion.easing.out)
                .withInitialValues({ transform: [{ translateY: motion.enterOffset / 2 }] })
      }
    >
      {children}
    </Animated.View>
  );
}
