import { useLingui } from "@lingui/react/macro";
import { View } from "react-native";
import type { NativeSliderProps } from "../../lib/native/native-controls";
import { NativeActionButton } from "./native-action-button";

/** Moves a value by one step inside `min` and `max`, without float drift (0.1 + 0.2). */
function stepped(value: number, by: number, { min, max, step }: NativeSliderProps): number {
  const next = Math.round((value + by * step) / step) * step;
  return Math.min(max, Math.max(min, Number(next.toFixed(10))));
}

/** The slider's stand-in where the running binary has no native slider: minus and plus buttons. */
export function NativeSliderStepper(props: NativeSliderProps) {
  const { t } = useLingui();
  const { value, min, max, disabled, onValueChange } = props;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <NativeActionButton
        accessibilityLabel={t`Decrease`}
        icon={{ ios: "minus", android: "remove", size: 16 }}
        prominence="secondary"
        size="compact"
        disabled={disabled || value <= min}
        onPress={() => onValueChange(stepped(value, -1, props))}
      />
      <NativeActionButton
        accessibilityLabel={t`Increase`}
        icon={{ ios: "plus", android: "add", size: 16 }}
        prominence="secondary"
        size="compact"
        disabled={disabled || value >= max}
        onPress={() => onValueChange(stepped(value, 1, props))}
      />
    </View>
  );
}
