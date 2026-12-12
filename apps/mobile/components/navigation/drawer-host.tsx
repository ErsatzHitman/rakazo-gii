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
import type { LayoutChangeEvent } from "react-native";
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
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { PaneLayoutContext } from "../../lib/layout/pane-layout";
import type { ShellSize } from "../../lib/layout/use-shell-layout";
import { useShellLayout } from "../../lib/layout/use-shell-layout";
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
import { draggedProgress, drawerSettlesOpen, settleDrawer } from "./drawer-motion";

const EDGE_WIDTH = 28;
const ACTIVATION_DISTANCE = 12;

/**
 * Keep destinations in the native stack and layer navigation over its home conversation. On a
 * wide window the navigation is a sidebar beside the stack instead of a drawer over it, in the
 * same tree, so folding or unfolding never remounts the conversation.
 */
export function DrawerHost({ active, children }: { active: boolean; children: ReactNode }) {
  const home = useSyncExternalStore(subscribeDrawer, drawerHome);
  const engaged = useSyncExternalStore(subscribeDrawer, drawerEngaged);
  const open = useSyncExternalStore(subscribeDrawer, drawerOpen);
  const reported = useWindowDimensions();
  const [measured, setMeasured] = useState<ShellSize | null>(null);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setMeasured((before) =>
      before?.width === width && before.height === height ? before : { width, height },
    );
  }, []);
  const rtl = I18nManager.isRTL;
  const layout = useShellLayout(home !== null, measured);
  const windowWidth = measured?.width ?? reported.width;
  const { persistent, width, startInset } = layout.sidebar;
  const { pane, sheet } = layout;
  const available = active && home !== null && !persistent;
  const shown = available && open;
  const direction = rtl ? -1 : 1;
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

  const wasPersistent = useRef(false);
  useLayoutEffect(() => {
    const leavingPersistent = wasPersistent.current && !persistent;
    wasPersistent.current = persistent;
    scheduleOnUI(() => {
      "worklet";
      if (persistent) {
        cancelAnimation(progress);
        progress.set(1);
        target.set(1);
      } else if (!available || leavingPersistent) {
        cancelAnimation(progress);
        progress.set(0);
        target.set(0);
      } else if (target.get() !== Number(shown)) {
        settleDrawer(drawer, shown);
      }
    });
  }, [available, drawer, persistent, progress, shown, target]);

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
          const distanceFromEdge = (direction === 1 ? touch.x : windowWidth - touch.x) - startInset;
          // Leave the rest of the conversation to its scroll, selection and swipe gestures,
          // and the system's own column beside the edge.
          if (distanceFromEdge < 0 || distanceFromEdge > EDGE_WIDTH) manager.fail();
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
      startInset,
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

  const paneLayout = useMemo(
    () => ({ width: pane.width, start: pane.start, persistent, sheet }),
    [pane.width, pane.start, persistent, sheet],
  );
  // Margins are logical so they hold whichever way the platform swaps left and right.
  const gapLeft = pane.start;
  const gapRight = windowWidth - pane.start - pane.width;
  const paneStyle =
    gapLeft === 0 && gapRight === 0
      ? styles.host
      : [
          styles.host,
          rtl
            ? { marginStart: gapRight, marginEnd: gapLeft }
            : { marginStart: gapLeft, marginEnd: gapRight },
        ];

  return (
    <GestureDetector gesture={pan}>
      <View onLayout={onLayout} style={[styles.host, { backgroundColor: tokens.background }]}>
        <View
          accessibilityElementsHidden={shown}
          importantForAccessibility={shown ? "no-hide-descendants" : "auto"}
          style={paneStyle}
        >
          <PaneLayoutContext.Provider value={paneLayout}>
            <SafeAreaInsetsContext.Provider value={pane.insets}>
              {children}
            </SafeAreaInsetsContext.Provider>
          </PaneLayoutContext.Provider>
        </View>
        {home && (persistent || (available && engaged)) ? (
          <View
            accessibilityElementsHidden={!shown && !persistent}
            accessibilityViewIsModal={shown}
            importantForAccessibility={shown || persistent ? "auto" : "no-hide-descendants"}
            onAccessibilityEscape={closeDrawer}
            pointerEvents={shown || persistent ? "auto" : "none"}
            style={persistent ? [styles.sidebar, { width }] : styles.overlay}
          >
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                scrim,
                { backgroundColor: tokens.overlay },
                persistent && styles.hidden,
              ]}
            >
              <Pressable accessible={false} onPress={closeDrawer} style={StyleSheet.absoluteFill} />
            </Animated.View>
            <Animated.View
              style={[styles.panel, persistent && styles.flushPanel, panel, { width }]}
            >
              <DrawerContent
                home={home}
                persistent={persistent}
                width={width}
                startInset={startInset}
                focusClose={shown && settledOpen}
              />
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
  sidebar: { position: "absolute", top: 0, bottom: 0, start: 0, zIndex: 1 },
  hidden: { display: "none" },
  flushPanel: { borderTopEndRadius: 0, borderBottomEndRadius: 0 },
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
