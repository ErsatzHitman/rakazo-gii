import type { ReactNode } from "react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  BackHandler,
  I18nManager,
  Keyboard,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
} from "react-native-reanimated";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { useMobileTokens } from "../../lib/native/native";
import {
  closeDrawer,
  drawerEngaged,
  drawerHome,
  drawerOpen,
  engageDrawer,
  setDrawerOpen,
  subscribeDrawer,
} from "../../lib/navigation/drawer";
import { DrawerContent } from "./drawer-content";
import type { DrawerMotion } from "./drawer-motion";
import { draggedProgress, drawerSettlesOpen, drawerWidth, settleDrawer } from "./drawer-motion";

const EDGE_WIDTH = 28;
const ACTIVATION_DISTANCE = 12;

/** Keep destinations in the native stack and layer navigation over its home conversation. */
export function DrawerHost({ active, children }: { active: boolean; children: ReactNode }) {
  const home = useSyncExternalStore(subscribeDrawer, drawerHome);
  const engaged = useSyncExternalStore(subscribeDrawer, drawerEngaged);
  const open = useSyncExternalStore(subscribeDrawer, drawerOpen);
  const available = active && home !== null;
  const shown = available && open;
  const { width: windowWidth } = useWindowDimensions();
  const direction = I18nManager.isRTL ? -1 : 1;
  const width = drawerWidth(windowWidth);
  const reduced = useReducedMotion();
  const [settledOpen, setSettledOpen] = useState(false);
  const progress = useSharedValue(0);
  const target = useSharedValue(0);
  const start = useSharedValue(0);
  const offset = useSharedValue(0);
  const tokens = useMobileTokens();
  const drawer = useMemo<DrawerMotion>(
    () => ({ progress, target, width, direction, reduced }),
    [progress, target, width, direction, reduced],
  );

  const canGesture = useRef(false);
  useLayoutEffect(() => {
    canGesture.current = available;
    if (!available) closeDrawer();
    return () => {
      canGesture.current = false;
    };
  }, [available]);

  const prepareGesture = useCallback(() => {
    if (canGesture.current) engageDrawer();
  }, []);
  const finishGesture = useCallback((next: boolean) => {
    if (canGesture.current) setDrawerOpen(next);
  }, []);

  useLayoutEffect(() => {
    scheduleOnUI(() => {
      "worklet";
      if (!available) {
        cancelAnimation(progress);
        progress.set(0);
        target.set(0);
      } else if (target.get() !== Number(shown)) {
        settleDrawer(drawer, shown);
      }
    });
  }, [available, drawer, progress, shown, target]);

  useEffect(() => {
    if (!shown) return;
    Keyboard.dismiss();
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      closeDrawer();
      return true;
    });
    return () => back.remove();
  }, [shown]);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(available)
        .maxPointers(1)
        .activeOffsetX([-ACTIVATION_DISTANCE, ACTIVATION_DISTANCE])
        .failOffsetY([-ACTIVATION_DISTANCE, ACTIVATION_DISTANCE])
        .onTouchesDown((event, manager) => {
          "worklet";
          const touch = event.changedTouches[0];
          if (!touch || target.get() === 1) return;
          const distanceFromEdge = direction === 1 ? touch.x : windowWidth - touch.x;
          // Leave the rest of the conversation to its scroll, selection and swipe gestures.
          if (distanceFromEdge > EDGE_WIDTH) manager.fail();
        })
        .onStart((event) => {
          "worklet";
          cancelAnimation(progress);
          start.set(progress.get());
          offset.set(event.translationX);
          scheduleOnRN(prepareGesture);
        })
        .onUpdate((event) => {
          "worklet";
          progress.set(draggedProgress(start.get(), event.translationX - offset.get(), drawer));
        })
        .onEnd((event, success) => {
          "worklet";
          const velocity = event.velocityX * direction;
          const next = success ? drawerSettlesOpen(progress.get(), velocity) : target.get() === 1;
          settleDrawer(drawer, next, success ? velocity : 0);
          if (success) scheduleOnRN(finishGesture, next);
        }),
    [
      available,
      direction,
      drawer,
      finishGesture,
      offset,
      prepareGesture,
      progress,
      start,
      target,
      windowWidth,
    ],
  );

  const scrim = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const panel = useAnimatedStyle(() =>
    reduced
      ? { opacity: progress.get() }
      : { transform: [{ translateX: (progress.get() - 1) * width * direction }] },
  );
  useAnimatedReaction(
    () => progress.get() === 1,
    (settled, before) => {
      if (settled !== before) scheduleOnRN(setSettledOpen, settled);
    },
  );

  return (
    <GestureDetector gesture={pan}>
      <View style={styles.host}>
        <View
          accessibilityElementsHidden={shown}
          importantForAccessibility={shown ? "no-hide-descendants" : "auto"}
          style={styles.host}
        >
          {children}
        </View>
        {available && engaged && home ? (
          <View
            accessibilityElementsHidden={!shown}
            accessibilityViewIsModal={shown}
            importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
            onAccessibilityEscape={closeDrawer}
            pointerEvents={shown ? "auto" : "none"}
            style={styles.overlay}
          >
            <Animated.View
              style={[StyleSheet.absoluteFill, scrim, { backgroundColor: tokens.overlay }]}
            >
              <Pressable accessible={false} onPress={closeDrawer} style={StyleSheet.absoluteFill} />
            </Animated.View>
            <Animated.View style={[styles.panel, panel, { width }]}>
              <DrawerContent home={home} focusClose={shown && settledOpen} />
            </Animated.View>
          </View>
        ) : null}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1 },
  overlay: { ...StyleSheet.absoluteFill, zIndex: 1 },
  panel: {
    position: "absolute",
    top: 0,
    bottom: 0,
    start: 0,
    borderTopEndRadius: 28,
    borderBottomEndRadius: 28,
    borderCurve: "continuous",
    overflow: "hidden",
  },
});
