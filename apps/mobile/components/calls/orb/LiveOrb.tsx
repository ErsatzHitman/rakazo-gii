import type { LiveOrbState } from "@rakazo/core";
import { useEffect } from "react";
import { View } from "react-native";
import Animated, {
  useAnimatedProps,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";
import { currentLevels, subscribeLevels } from "../../../lib/calls/live/live-levels";
import { levelSpeed, orbPresentation, smoothSpeed } from "../../../lib/calls/live/orb-presentation";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export const LIVE_ORB_SIZE = 36;
const CENTER = LIVE_ORB_SIZE / 2;
const RING_RADIUS = 15;
const CORE_RADIUS = 9;
const ARC_LENGTH = 2 * Math.PI * RING_RADIUS;

/** Per state: breaths per second, how far the ring dims and how far the core grows with each. */
const MOTION: Record<LiveOrbState, { rate: number; ring: number; core: number }> = {
  connecting: { rate: 0.5, ring: 0.4, core: 0 },
  speaking: { rate: 1.6, ring: 0, core: 0.15 },
  awaiting: { rate: 0, ring: 0, core: 0 },
  working: { rate: 0, ring: 0, core: 0 },
  muted: { rate: 0, ring: 0, core: 0 },
  listening: { rate: 0.25, ring: 0, core: 0.06 },
};
const LEVEL_KIND = { none: 0, out: 1, mic: 2 } as const;

/**
 * The live call's presence in the card, in the bot's colour. Levels from the audio engine change
 * only how fast it moves, and reach it through shared values, so no frame renders React.
 */
export function LiveOrb({ state, color }: { state: LiveOrbState; color: string }) {
  const reducedMotion = useReducedMotion();
  const ringOpacity = useSharedValue(0);
  const coreScale = useSharedValue(0);
  const arcOpacity = useSharedValue(0);
  const rate = useSharedValue(0);
  const ringDim = useSharedValue(0);
  const coreGrow = useSharedValue(0);
  const spinRate = useSharedValue(0);
  const levelKind = useSharedValue<number>(0);
  const micLevel = useSharedValue(0);
  const outLevel = useSharedValue(0);
  const speed = useSharedValue(1);
  const phase = useSharedValue(0);
  const angle = useSharedValue(0);

  const frame = useFrameCallback((info) => {
    "worklet";
    const elapsed = info.timeSincePreviousFrame ?? 0;
    const level =
      levelKind.value === LEVEL_KIND.out
        ? outLevel.value
        : levelKind.value === LEVEL_KIND.mic
          ? micLevel.value
          : 0;
    speed.value = smoothSpeed(speed.value, levelSpeed(level), elapsed);
    phase.value = (phase.value + (elapsed / 1000) * rate.value * speed.value) % 1;
    angle.value = (angle.value + (elapsed / 1000) * spinRate.value * speed.value) % 360;
  }, !reducedMotion);

  useEffect(() => {
    frame.setActive(!reducedMotion);
  }, [frame, reducedMotion]);

  useEffect(() => {
    const presentation = orbPresentation(state, reducedMotion);
    const fade = { duration: presentation.crossfadeMs };
    ringOpacity.value = withTiming(presentation.ringOpacity, fade);
    coreScale.value = withTiming(presentation.coreScale, fade);
    arcOpacity.value = withTiming(state === "working" ? 1 : 0, fade);
    const motion = MOTION[state];
    rate.value = reducedMotion ? 0 : motion.rate;
    ringDim.value = motion.ring;
    coreGrow.value = motion.core;
    spinRate.value = presentation.spin > 0 ? 360 / presentation.spin : 0;
    levelKind.value = LEVEL_KIND[presentation.level];
    if (reducedMotion) {
      phase.value = 0;
      angle.value = 0;
    }
  }, [
    state,
    reducedMotion,
    ringOpacity,
    coreScale,
    arcOpacity,
    rate,
    ringDim,
    coreGrow,
    spinRate,
    levelKind,
    phase,
    angle,
  ]);

  useEffect(() => {
    if (reducedMotion) return;
    const apply = (levels: { mic: number; out: number }) => {
      micLevel.value = levels.mic;
      outLevel.value = levels.out;
    };
    apply(currentLevels());
    return subscribeLevels(apply);
  }, [reducedMotion, micLevel, outLevel]);

  const ringProps = useAnimatedProps(() => {
    const breath = 0.5 - 0.5 * Math.cos(2 * Math.PI * phase.value);
    return { opacity: ringOpacity.value * (1 - ringDim.value * breath) };
  });
  const coreProps = useAnimatedProps(() => {
    const breath = 0.5 - 0.5 * Math.cos(2 * Math.PI * phase.value);
    return { r: CORE_RADIUS * coreScale.value * (1 + coreGrow.value * breath) };
  });
  const arcProps = useAnimatedProps(() => ({
    opacity: arcOpacity.value,
    rotation: angle.value,
  }));

  return (
    <View accessible={false} style={{ width: LIVE_ORB_SIZE, height: LIVE_ORB_SIZE }}>
      <Svg
        width={LIVE_ORB_SIZE}
        height={LIVE_ORB_SIZE}
        viewBox={`0 0 ${LIVE_ORB_SIZE} ${LIVE_ORB_SIZE}`}
      >
        <AnimatedCircle
          cx={CENTER}
          cy={CENTER}
          r={RING_RADIUS}
          stroke={color}
          strokeWidth={2}
          fill="none"
          animatedProps={ringProps}
        />
        <AnimatedCircle cx={CENTER} cy={CENTER} fill={color} animatedProps={coreProps} />
        <AnimatedCircle
          cx={CENTER}
          cy={CENTER}
          r={RING_RADIUS}
          stroke={color}
          strokeWidth={3}
          strokeLinecap="round"
          strokeDasharray={`${ARC_LENGTH / 4} ${ARC_LENGTH}`}
          fill="none"
          origin={`${CENTER}, ${CENTER}`}
          animatedProps={arcProps}
        />
      </Svg>
    </View>
  );
}
