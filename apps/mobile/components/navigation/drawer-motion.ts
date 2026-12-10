import type { SharedValue } from "react-native-reanimated";
import { ReduceMotion, withSpring, withTiming } from "react-native-reanimated";
import { motion } from "../../lib/appearance/motion";

/** The drawer's movement, shared by the drawer and the edge that swipes it open. */
export type DrawerMotion = {
  /** 0 closed, 1 open; follows the finger while dragged. */
  progress: SharedValue<number>;
  /** Where the drawer is heading, so a settle already under way is not started twice. */
  target: SharedValue<number>;
  width: number;
  /** +1 when the drawer opens from the left, -1 when it opens from the right (right-to-left). */
  direction: 1 | -1;
  reduced: boolean;
};

/** The drawer is as wide as most of the window, up to a comfortable reading width. */
export function drawerWidth(windowWidth: number): number {
  return Math.min(Math.round(windowWidth * 0.86), 360);
}

/** Below this speed (points per second) a release settles on the nearer side. */
const FLING_SPEED = 500;
const GENTLE = motion.spring.gentle;
const QUICK = motion.duration.quick;

/**
 * Whether a released drag settles open: a flick goes the way it was thrown, a slow release to the
 * nearer side. `velocity` is in points per second toward open.
 */
export function drawerSettlesOpen(progress: number, velocity: number): boolean {
  "worklet";
  if (Math.abs(velocity) > FLING_SPEED) return velocity > 0;
  return progress > 0.5;
}

/** Where a drag moves the drawer: from where it started, by the finger, never past either end. */
export function draggedProgress(start: number, translation: number, drawer: DrawerMotion): number {
  "worklet";
  return Math.min(1, Math.max(0, start + (translation * drawer.direction) / drawer.width));
}

/**
 * Moves the drawer open or closed on the gentle spring, carrying the release's speed (points per
 * second toward open), or fades it with Reduce Motion on.
 */
export function settleDrawer(drawer: DrawerMotion, open: boolean, velocity = 0): void {
  "worklet";
  const to = open ? 1 : 0;
  drawer.target.set(to);
  drawer.progress.set(
    drawer.reduced
      ? withTiming(to, { duration: QUICK, reduceMotion: ReduceMotion.Never })
      : withSpring(to, { ...GENTLE, overshootClamping: true, velocity: velocity / drawer.width }),
  );
}
