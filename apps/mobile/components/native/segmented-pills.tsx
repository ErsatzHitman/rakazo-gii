import { Pressable, Text, View } from "react-native";
import { dimOnPress } from "../../lib/appearance/press";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native/native";
import type { NativeSegmentedControlProps } from "../../lib/native/native-controls";
/** The pre-native segmented control, kept for Android and for an empty selection. */
export function SegmentedPills<T extends string>({
  accessibilityLabel,
  value,
  onChange,
  options,
  disabled = false,
  stacked = false,
}: NativeSegmentedControlProps<T> & { stacked?: boolean }) {
  const tokens = useMobileTokens();
  // The selected segment sits lighter than the track in both palettes.
  const selectedFill = useResolvedAppearance() === "light" ? tokens.popover : tokens.chatUser;
  return (
    <View
      accessibilityLabel={accessibilityLabel}
      style={{
        flexDirection: stacked ? "column" : "row",
        padding: 2,
        borderRadius: 10,
        backgroundColor: tokens.accent,
      }}
    >
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            onPress={() => onChange(option.value)}
            style={dimOnPress({
              flex: stacked ? undefined : 1,
              minWidth: 0,
              minHeight: 48,
              justifyContent: "center",
              alignItems: "center",
              backgroundColor: selected ? selectedFill : "transparent",
              borderRadius: 8,
              paddingVertical: 8,
              paddingHorizontal: 6,
              opacity: disabled ? 0.5 : 1,
            })}
          >
            <Text style={{ color: selected ? tokens.foreground : tokens.mutedForeground }}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
