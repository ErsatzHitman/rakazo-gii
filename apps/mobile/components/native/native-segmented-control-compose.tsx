import {
  Host,
  SegmentedButton,
  SingleChoiceSegmentedButtonRow,
  Text,
} from "@expo/ui/jetpack-compose";
import { alpha, fillMaxWidth, height, weight } from "@expo/ui/jetpack-compose/modifiers";
import { touchTarget } from "@rakazo/ui-tokens/layout";
import { Pressable, StyleSheet, View } from "react-native";
import { fonts } from "../../lib/appearance/fonts";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native/native";
import type { NativeSegmentedControlProps } from "../../lib/native/native-controls";

/** Loaded only after the running binary's Compose views have been checked. */
export default function ComposeSegmentedControl<T extends string>({
  accessibilityLabel,
  value,
  onChange,
  options,
  disabled = false,
}: NativeSegmentedControlProps<T>) {
  const tokens = useMobileTokens();
  const scheme = useResolvedAppearance();
  const selectedFill = tokens.card;
  const colors = {
    activeContainerColor: selectedFill,
    inactiveContainerColor: tokens.muted,
    activeContentColor: tokens.foreground,
    inactiveContentColor: tokens.mutedForeground,
    activeBorderColor: tokens.controlEdge,
    inactiveBorderColor: tokens.controlEdge,
    disabledActiveContainerColor: selectedFill,
    disabledInactiveContainerColor: tokens.muted,
    disabledActiveContentColor: tokens.foreground,
    disabledInactiveContentColor: tokens.mutedForeground,
    disabledActiveBorderColor: tokens.controlEdge,
    disabledInactiveBorderColor: tokens.controlEdge,
  };
  return (
    <View style={{ alignSelf: "stretch", height: touchTarget }}>
      <View importantForAccessibility="no-hide-descendants" pointerEvents="none">
        <Host colorScheme={scheme} seedColor={tokens.primary} style={{ height: touchTarget }}>
          <SingleChoiceSegmentedButtonRow
            modifiers={[fillMaxWidth(), height(touchTarget), alpha(disabled ? 0.38 : 1)]}
          >
            {options.map((option) => (
              <SegmentedButton
                key={option.value}
                selected={value === option.value}
                enabled={!disabled}
                colors={colors}
                modifiers={[weight(1)]}
                onClick={() => {
                  if (!disabled) onChange(option.value);
                }}
              >
                <SegmentedButton.Label>
                  <Text
                    maxLines={1}
                    softWrap={false}
                    overflow="clip"
                    style={{ fontSize: 14, fontFamily: fonts.body }}
                  >
                    {option.label}
                  </Text>
                </SegmentedButton.Label>
              </SegmentedButton>
            ))}
          </SingleChoiceSegmentedButtonRow>
        </Host>
      </View>
      {/* Expo's semantics modifier cannot merge or clear the Material and label nodes.
            Own a single labeled radio per segment, including the group name, as on the switch. */}
      <View style={[StyleSheet.absoluteFill, { flexDirection: "row" }]}>
        {options.map((option) => (
          <Pressable
            key={option.value}
            accessible
            accessibilityRole="radio"
            accessibilityLabel={`${accessibilityLabel}, ${option.label}`}
            accessibilityState={{
              checked: value === option.value,
              selected: value === option.value,
              disabled,
            }}
            disabled={disabled}
            onPress={() => {
              if (!disabled) onChange(option.value);
            }}
            style={{ flex: 1 }}
          />
        ))}
      </View>
    </View>
  );
}
