import { Host, Picker, Text } from "@expo/ui/swift-ui";
import {
  disabled as disable,
  labelsHidden,
  pickerStyle,
  tag,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { touchTarget } from "@rakazo/ui-tokens/layout";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native/native";
import { selectionChangeHandler } from "../../lib/native/native-control-actions";
import type { NativeSegmentedControlProps } from "../../lib/native/native-controls";
import { useStackedSettings } from "../settings/leading-width";
import { SegmentedPills } from "./segmented-pills";

/** SwiftUI segmented picker. An unmatched value keeps the pill fallback. */
export function NativeSegmentedControl<T extends string>({
  accessibilityLabel,
  value,
  onChange,
  options,
  disabled = false,
}: NativeSegmentedControlProps<T>) {
  const scheme = useResolvedAppearance();
  const stacked = useStackedSettings();
  const tokens = useMobileTokens();
  const selected = options.some((option) => option.value === value) ? value : undefined;
  const select = selectionChangeHandler(value, disabled, onChange);
  if (selected === undefined) {
    return (
      <SegmentedPills
        accessibilityLabel={accessibilityLabel}
        disabled={disabled}
        onChange={select}
        options={options}
        value={value}
        stacked={stacked}
      />
    );
  }
  return (
    <Host
      colorScheme={scheme}
      matchContents={{ vertical: true }}
      style={{ alignSelf: "stretch", minHeight: stacked ? touchTarget : 32 }}
    >
      <Picker
        label={accessibilityLabel}
        modifiers={[
          pickerStyle(stacked ? "menu" : "segmented"),
          labelsHidden(),
          ...(stacked ? [tint(tokens.foreground)] : []),
          ...(disabled ? [disable(true)] : []),
        ]}
        onSelectionChange={(selection) => {
          const match = options.find((option) => option.value === selection);
          if (match) select(match.value);
        }}
        selection={selected}
      >
        {options.map((option) => (
          <Text key={option.value} modifiers={[tag(option.value)]}>
            {option.label}
          </Text>
        ))}
      </Picker>
    </Host>
  );
}
