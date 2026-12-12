import { typeScale } from "@rakazo/ui-tokens";
import { StyleSheet, Text, View } from "react-native";
import { shape } from "../../lib/appearance/shape";
import { native, useThemedStyles } from "../../lib/native/native";
import { SettingsRow, useStackedSettings } from "../settings/settings-group";
import { InlineInput } from "../ui/inline-input";
import { createModelsStyles } from "./model-connection-styles";

/** A row that shows or hides the section below it. */
export function DisclosureRow({
  label,
  expanded,
  onPress,
}: {
  label: string;
  expanded: boolean;
  onPress: () => void;
}) {
  const styles = useThemedStyles(createModelsStyles);
  return (
    <View style={styles.card}>
      <SettingsRow
        title={label}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        chevron={expanded ? "down" : "right"}
        onPress={onPress}
      />
    </View>
  );
}

/**
 * A whole-number limit. Its placeholder shows the value that applies while empty.
 */
export function LimitField({
  label,
  value,
  onChangeText,
  maxLength,
  busy,
  placeholder,
}: {
  label: string;
  value: string;
  onChangeText: (next: string) => void;
  maxLength: number;
  busy: boolean;
  /** The value that applies while the field is empty. */
  placeholder?: string;
}) {
  const styles = useThemedStyles(createLimitStyles);
  const stacked = useStackedSettings();
  return (
    <View style={[styles.row, stacked && styles.stacked]}>
      <Text style={[styles.label, !stacked && styles.inlineLabel]}>{label}</Text>
      <InlineInput
        outlined
        accessibilityLabel={label}
        editable={!busy}
        keyboardType="number-pad"
        maxLength={maxLength}
        onChangeText={onChangeText}
        placeholder={placeholder}
        style={[styles.input, !stacked && styles.inlineInput]}
        value={value}
      />
    </View>
  );
}

function createLimitStyles() {
  return StyleSheet.create({
    row: {
      ...shape.row,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 6,
    },
    stacked: { flexDirection: "column", alignItems: "stretch", gap: 6, paddingVertical: 12 },
    inlineLabel: { flex: 1 },
    label: { color: native.label, ...typeScale.body },
    input: {
      ...shape.option,
      minHeight: 44,
      paddingHorizontal: 10,
      paddingVertical: 8,
      backgroundColor: native.page,
      color: native.label,
      // No line height: Android draws a single-line field's text off centre with one.
      fontSize: typeScale.body.fontSize,
      fontVariant: ["tabular-nums"],
    },
    inlineInput: { minWidth: 96, maxWidth: "45%", textAlign: "right" },
  });
}
