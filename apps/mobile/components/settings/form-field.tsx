import { typeScale } from "@rakazo/ui-tokens";
import type { ComponentPropsWithRef } from "react";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { fieldFocusRing, shape } from "../../lib/appearance/shape";
import { useMobileTokens } from "../../lib/native/native";

/**
 * A single-line field standing on its own in a form: the card fill with no border, and an ink
 * ring while it has focus. The ring's width is always reserved, so focusing never moves the text.
 */
export function FormField({
  label,
  onLabelPress,
  nested,
  onFocus,
  onBlur,
  ...props
}: Omit<ComponentPropsWithRef<typeof TextInput>, "style"> & {
  label?: string;
  onLabelPress?: () => void;
  /** A field inside a card needs the contrasting page fill. */
  nested?: boolean;
}) {
  const tokens = useMobileTokens();
  const [focused, setFocused] = useState(false);
  const input = (
    <TextInput
      accessibilityLabel={label}
      placeholderTextColor={tokens.faintForeground}
      cursorColor={tokens.foreground}
      {...props}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      style={{
        ...shape.field,
        borderWidth: fieldFocusRing,
        borderColor: focused ? tokens.foreground : "transparent",
        paddingHorizontal: shape.row.paddingHorizontal - fieldFocusRing,
        paddingVertical: 10,
        backgroundColor: nested ? tokens.background : tokens.card,
        color: tokens.foreground,
        // No line height: Android draws a single-line field's text off centre with one.
        fontSize: typeScale.body.fontSize,
      }}
    />
  );
  if (!label) return input;
  return (
    <View style={{ gap: 8 }}>
      <Text
        accessibilityElementsHidden
        importantForAccessibility="no"
        onPress={onLabelPress}
        style={{
          ...typeScale.label,
          color: tokens.mutedForeground,
          paddingHorizontal: shape.row.paddingHorizontal,
        }}
      >
        {label}
      </Text>
      {input}
    </View>
  );
}
