import { typeScale } from "@rakazo/ui-tokens";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { shape } from "../../lib/appearance/shape";
import { native, useThemedStyles } from "../../lib/native/native";
import { SettingsRow } from "../settings/settings-group";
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
 * A whole-number limit, such as maximum output tokens, as a row of a `SettingsGroup`: its name on
 * the left and the number on the right, with the value that applies while empty as placeholder.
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
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        editable={!busy}
        keyboardType="number-pad"
        maxLength={maxLength}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={native.tertiaryLabel}
        style={styles.input}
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
    },
    label: { flex: 1, color: native.label, ...typeScale.body },
    input: {
      minWidth: 96,
      alignSelf: "stretch",
      color: native.label,
      // No line height: Android draws a single-line field's text off centre with one.
      fontSize: typeScale.body.fontSize,
      textAlign: "right",
      fontVariant: ["tabular-nums"],
    },
  });
}
