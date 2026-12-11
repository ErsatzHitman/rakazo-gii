import Slider from "@expo/ui/community/slider";
import { useMobileTokens } from "../../lib/native/native";
import type { NativeSliderProps } from "../../lib/native/native-controls";

/** SwiftUI slider. The visible label and value stay in the surrounding row. */
export function NativeSlider({
  value,
  min,
  max,
  step,
  disabled,
  accessibilityLabel,
  onValueChange,
}: NativeSliderProps) {
  const tokens = useMobileTokens();
  return (
    <Slider
      value={value}
      minimumValue={min}
      maximumValue={max}
      step={step}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel}
      minimumTrackTintColor={tokens.foreground}
      onValueChange={onValueChange}
      style={{ alignSelf: "stretch" }}
    />
  );
}
