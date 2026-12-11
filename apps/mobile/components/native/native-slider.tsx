import { lazy, Suspense } from "react";
import { Platform } from "react-native";
import { isComposeViewAvailable } from "../../lib/native/compose-available";
import { useMobileTokens } from "../../lib/native/native";
import type { NativeSliderProps } from "../../lib/native/native-controls";
import { NativeSliderStepper } from "./native-slider-stepper";

/** Steps past this draw as a row of tick marks; the slider slides freely and the value snaps. */
const TICKS_MAX = 20;

function snapped(value: number, min: number, max: number, step: number): number {
  const steps = Math.round((value - min) / step);
  return Math.min(Math.max(Number((min + steps * step).toFixed(6)), min), max);
}

// Loading Expo UI's slider is safe only after checking the running binary's views.
const ExpoSlider = lazy(() => import("@expo/ui/community/slider"));

/** Android slider: Material 3 where the binary has it, else minus and plus buttons. iOS uses SwiftUI. */
export function NativeSlider(props: NativeSliderProps) {
  const tokens = useMobileTokens();
  const { value, min, max, step, disabled, accessibilityLabel, onValueChange } = props;
  const fallback = <NativeSliderStepper {...props} />;
  const smooth = step > 0 && (max - min) / step > TICKS_MAX;
  if (
    Platform.OS !== "android" ||
    !isComposeViewAvailable("HostView") ||
    !isComposeViewAvailable("SliderView")
  ) {
    return fallback;
  }
  return (
    <Suspense fallback={fallback}>
      <ExpoSlider
        value={value}
        minimumValue={min}
        maximumValue={max}
        step={smooth ? 0 : step}
        disabled={disabled}
        accessibilityLabel={accessibilityLabel}
        minimumTrackTintColor={tokens.foreground}
        maximumTrackTintColor={tokens.secondary}
        thumbTintColor={tokens.foreground}
        onValueChange={(next) => onValueChange(smooth ? snapped(next, min, max, step) : next)}
        style={{ alignSelf: "stretch" }}
      />
    </Suspense>
  );
}
