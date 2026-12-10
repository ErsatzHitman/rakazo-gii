import { Easing, FadeIn, FadeInDown } from "react-native-reanimated";

/**
 * One set of timings and curves for custom motion, so a control leaving, a row arriving and a state
 * appearing feel like the same app. Navigation and native controls keep the platform's own.
 */
export const motion = {
  duration: {
    /** A control getting out of the way: fast enough to never be waited on. */
    press: 120,
    /** A small state change: a chip, a toggle, a control swapping its icon. */
    quick: 160,
    /** Content arriving on a screen: an empty state, a loaded list, a new message. */
    enter: 240,
    /** One pass of a loading pulse. */
    pulse: 900,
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
    snappy: { damping: 22, stiffness: 260, mass: 0.9 },
    /** The drawer and sheets: a larger travel that eases in to rest. */
    gentle: { damping: 26, stiffness: 180, mass: 1 },
  },
  /** How far a card, pill or circle shrinks under the finger. */
  pressScale: 0.97,
  /** How far content rises as it fades in. */
  enterOffset: 6,
  /** The delay between items entering together, and how many items take a step. */
  stagger: { step: 30, items: 6 },
} as const;

/**
 * When the item at `index` starts entering in a list arriving together: the first items step in
 * one after another and the rest arrive with the last of them, so a long list never waits.
 */
export function enterDelay(index: number): number {
  return Math.min(Math.max(index, 0), motion.stagger.items - 1) * motion.stagger.step;
}

/**
 * The `entering` animation for content arriving on a screen: a fade and a short rise, or a plain
 * fade with Reduce Motion on. Pass the item's index to stagger a list.
 */
export function riseIn(reducedMotion: boolean, index = 0) {
  const delay = enterDelay(index);
  if (reducedMotion) return FadeIn.duration(motion.duration.quick).delay(delay);
  return FadeInDown.duration(motion.duration.enter)
    .delay(delay)
    .easing(motion.easing.out)
    .withInitialValues({ transform: [{ translateY: motion.enterOffset }] });
}
