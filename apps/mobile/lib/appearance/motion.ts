import { Easing, FadeInDown } from "react-native-reanimated";

/**
 * One set of timings and curves for custom motion, so a control leaving, a row arriving and a state
 * appearing feel like the same app. Navigation and native controls keep the platform's own.
 */
export const motion = {
  duration: {
    /** A control getting out of the way: fast enough to never be waited on. */
    press: 100,
    /** A small state change: a chip, a toggle, a control swapping its icon. */
    quick: 120,
    /** Content arriving on a screen: an empty state, a loaded list, a new message. */
    enter: 240,
    /** One pass of the loading highlight. */
    pulse: 1100,
  },
  // Built when first used, so a module that only reads a duration never needs the curve.
  easing: {
    /** Entering and leaving: quick off the mark, soft landing. */
    get out() {
      return Easing.bezier(0.23, 1, 0.32, 1);
    },
    /** Movement that starts and ends on screen. */
    get inOut() {
      return Easing.bezier(0.77, 0, 0.175, 1);
    },
  },
  /** Springs for `withSpring`, by what they move. */
  spring: {
    /** A press releasing, a small swap: settles fast with no visible bounce. */
    snappy: { damping: 31, stiffness: 260, mass: 0.9 },
    /** The drawer and sheets: a larger travel that eases in to rest. */
    gentle: { damping: 27, stiffness: 180, mass: 1 },
  },
  /** How far a card, pill or circle shrinks under the finger. */
  pressScale: 0.98,
  /** How far content rises as it fades in. */
  enterOffset: 8,
} as const;

/** Let content arrive together. Reduced Motion skips both the rise and the fade. */
export function riseIn(reducedMotion: boolean) {
  if (reducedMotion) return undefined;
  return FadeInDown.duration(motion.duration.enter)
    .easing(motion.easing.out)
    .withInitialValues({ transform: [{ translateY: motion.enterOffset }] });
}
