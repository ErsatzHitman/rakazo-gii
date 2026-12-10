import { useState } from "react";
import type { StyleProp, TextInputProps, TextStyle } from "react-native";
import { StyleSheet, TextInput } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { fieldFocusRing, shape } from "../../lib/appearance/shape";
import { native, useThemedStyles } from "../../lib/native/native";

/**
 * A single-line field on the card fill that draws an ink ring while focused. `onPage` uses the
 * page fill instead, for a field that sits inside a card.
 */
export function ModelTextField({
  onPage = false,
  style,
  onFocus,
  onBlur,
  ...props
}: Omit<TextInputProps, "style"> & { onPage?: boolean; style?: StyleProp<TextStyle> }) {
  const styles = useThemedStyles(createStyles);
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      placeholderTextColor={native.tertiaryLabel}
      {...props}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      style={[styles.field, onPage && styles.onPage, focused && styles.focused, style]}
    />
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    field: {
      ...shape.field,
      backgroundColor: native.groupedCell,
      // The ring's width is always reserved, so focusing never moves the text.
      borderWidth: fieldFocusRing,
      borderColor: "transparent",
      color: native.label,
      paddingHorizontal: 16,
      paddingVertical: 12,
      // No line height: Android draws a single-line field's text off centre with one.
      fontSize: 17,
    },
    onPage: { backgroundColor: native.page },
    focused: { borderColor: tokens.foreground },
  });
}
