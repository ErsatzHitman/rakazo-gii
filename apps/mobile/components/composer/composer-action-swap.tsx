import type { ReactNode } from "react";
import { useState } from "react";
import Animated, { useReducedMotion, ZoomIn } from "react-native-reanimated";
import { motion } from "../../lib/appearance/motion";

/**
 * The composer's trailing action (call, send or stop). When it changes kind, the new button
 * grows into place, so the swap reads as one control changing its job. The button a composer
 * opens with does not animate.
 */
export function ComposerActionSwap({ kind, children }: { kind: string; children: ReactNode }) {
  const reducedMotion = useReducedMotion();
  const [first] = useState(kind);
  const [swapped, setSwapped] = useState(false);
  if (kind !== first && !swapped) setSwapped(true);
  return (
    <Animated.View
      key={kind}
      entering={
        swapped && !reducedMotion
          ? ZoomIn.duration(motion.duration.quick)
              .easing(motion.easing.out)
              .withInitialValues({ transform: [{ scale: 0.84 }] })
          : undefined
      }
    >
      {children}
    </Animated.View>
  );
}
