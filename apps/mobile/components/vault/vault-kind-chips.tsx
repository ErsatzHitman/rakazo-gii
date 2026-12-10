import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { ScrollView, StyleSheet, Text } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { shape } from "../../lib/appearance/shape";
import { useThemedStyles } from "../../lib/native/native";
import { PressableScale } from "../ui/pressable-scale";

/**
 * The kind filter as content-sized chips in a row that scrolls sideways, for more kinds than a
 * segmented control fits without clipping a label.
 */
export function VaultKindChips<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (value: T) => void;
  options: readonly { value: T; label: string }[];
}) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  return (
    <ScrollView
      accessibilityLabel={t`Kind`}
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      keyboardShouldPersistTaps="handled"
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <PressableScale
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={[styles.chip, selected ? styles.selected : styles.idle]}
          >
            <Text numberOfLines={1} style={selected ? styles.selectedLabel : styles.idleLabel}>
              {option.label}
            </Text>
          </PressableScale>
        );
      })}
    </ScrollView>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  const label = { ...typeScale.caption, fontWeight: "600" } as const;
  return StyleSheet.create({
    row: { gap: 8 },
    chip: {
      height: 36,
      paddingHorizontal: 14,
      justifyContent: "center",
      ...shape.pill,
    },
    selected: { backgroundColor: tokens.primary },
    idle: { backgroundColor: tokens.secondary },
    selectedLabel: { ...label, color: tokens.primaryForeground },
    idleLabel: { ...label, color: tokens.mutedForeground },
  });
}
