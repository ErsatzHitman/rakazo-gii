import { Easing } from "react-native-reanimated";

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
  /** How far content rises as it fades in. */
  enterOffset: 6,
} as const;
