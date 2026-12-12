import { useEffect, useRef, useState } from "react";
import { I18nManager } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { motion } from "../../lib/appearance/motion";
import { shape } from "../../lib/appearance/shape";
import type { NativeSegmentedControlProps } from "../../lib/native/native-controls";
import type { SegmentedPillsProps } from "./segmented-track";
import { SegmentedTrack, TRACK_PADDING, useSelectedPillStyle } from "./segmented-track";

/**
 * The custom segmented control with a selected pill that springs to the chosen segment on the UI
 * thread. With Reduce Motion, or when the track resizes, it moves there at once. No selection
 * hides the pill.
 */
export function SegmentedPills<T extends string>(props: SegmentedPillsProps<T>) {
  if (props.stacked) return <SegmentedTrack {...props} />;
  return <SlidingPills {...props} />;
}

function SlidingPills<T extends string>(props: NativeSegmentedControlProps<T>) {
  const reducedMotion = useReducedMotion();
  const selectedPill = useSelectedPillStyle();
  const [trackWidth, setTrackWidth] = useState(0);
  const index = props.options.findIndex((option) => option.value === props.value);
  const segment =
    props.options.length > 0 ? (trackWidth - TRACK_PADDING * 2) / props.options.length : 0;
  // The pill is laid out at the first selected segment and moves from there, so its first frame
  // is already in place.
  const home = useRef<number | null>(null);
  if (home.current === null && index >= 0) home.current = index;
  const offset = useSharedValue(0);
  const laidOutSegment = useRef(segment);
  useEffect(() => {
    if (home.current === null || index < 0 || segment <= 0) return;
    const target = (index - home.current) * segment * (I18nManager.isRTL ? -1 : 1);
    const resized = laidOutSegment.current !== segment;
    laidOutSegment.current = segment;
    if (resized || reducedMotion) offset.set(target);
    else offset.set(withSpring(target, motion.spring.snappy));
  }, [index, segment, reducedMotion, offset]);
  const moving = useAnimatedStyle(() => ({ transform: [{ translateX: offset.get() }] }));
  const indicator =
    segment > 0 && index >= 0 && home.current !== null ? (
      <Animated.View
        pointerEvents="none"
        style={[
          {
            ...shape.pill,
            position: "absolute",
            top: TRACK_PADDING,
            bottom: TRACK_PADDING,
            start: TRACK_PADDING + home.current * segment,
            width: segment,
          },
          selectedPill,
          moving,
        ]}
      />
    ) : undefined;
  return (
    <SegmentedTrack
      {...props}
      indicator={indicator}
      onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
    />
  );
}
