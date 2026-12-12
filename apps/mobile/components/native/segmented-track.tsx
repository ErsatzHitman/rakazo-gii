import { typeScale } from "@rakazo/ui-tokens";
import { touchTarget } from "@rakazo/ui-tokens/layout";
import type { ReactNode } from "react";
import type { LayoutChangeEvent, ViewStyle } from "react-native";
import { Pressable, Text, View } from "react-native";
import { floatingShadow } from "../../lib/appearance/elevation";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native/native";
import type { NativeSegmentedControlProps } from "../../lib/native/native-controls";
import { Checkmark } from "../ui/row-accessories";

export type SegmentedPillsProps<T extends string> = NativeSegmentedControlProps<T> & {
  stacked?: boolean;
};

/** Space between the track's edge and the selected pill. */
export const TRACK_PADDING = 3;

/**
 * The selected pill's look: white and lifted on the light track; in dark, a second layer of the
 * track's grey, so it sits lighter than the track wherever the control is.
 */
export function useSelectedPillStyle(): ViewStyle {
  const tokens = useMobileTokens();
  const appearance = useResolvedAppearance();
  return appearance === "light"
    ? { backgroundColor: tokens.popover, ...floatingShadow(appearance) }
    : { backgroundColor: tokens.secondary };
}

/**
 * A pill track of equal segments. `indicator` draws a selected pill that moves between them;
 * without one, the selected segment carries the pill itself.
 */
export function SegmentedTrack<T extends string>({
  accessibilityLabel,
  value,
  onChange,
  options,
  disabled = false,
  stacked = false,
  indicator,
  onLayout,
}: SegmentedPillsProps<T> & {
  indicator?: ReactNode;
  onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const tokens = useMobileTokens();
  const selectedPill = useSelectedPillStyle();
  return (
    <View
      accessibilityLabel={accessibilityLabel}
      onLayout={onLayout}
      style={{
        ...(stacked ? shape.option : shape.pill),
        flexDirection: stacked ? "column" : "row",
        padding: TRACK_PADDING,
        backgroundColor: tokens.secondary,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {indicator}
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole={stacked ? "radio" : "button"}
            accessibilityLabel={stacked ? `${accessibilityLabel}, ${option.label}` : undefined}
            accessibilityState={{ selected, disabled, checked: stacked ? selected : undefined }}
            disabled={disabled}
            onPress={() => onChange(option.value)}
            style={dimOnPress([
              {
                ...(stacked ? shape.option : shape.pill),
                ...(stacked ? { flexDirection: "row", gap: 8 } : { flex: 1 }),
                minHeight: touchTarget,
                paddingHorizontal: 12,
                paddingVertical: 8,
                alignItems: "center",
                justifyContent: "center",
              },
              selected && !indicator ? selectedPill : null,
            ])}
          >
            <Text
              numberOfLines={stacked ? undefined : 1}
              style={{
                ...typeScale.secondary,
                ...(stacked ? { flex: 1 } : { textAlign: "center" }),
                fontWeight: selected ? "600" : "500",
                color: selected ? tokens.foreground : tokens.mutedForeground,
              }}
            >
              {option.label}
            </Text>
            {stacked && selected ? <Checkmark /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}
