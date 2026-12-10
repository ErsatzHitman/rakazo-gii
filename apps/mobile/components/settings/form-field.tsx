import { typeScale } from "@rakazo/ui-tokens";
import { useState } from "react";
import type { TextInputProps } from "react-native";
import { TextInput } from "react-native";
import { fieldFocusRing, shape } from "../../lib/appearance/shape";
import { useMobileTokens } from "../../lib/native/native";

/**
 * A single-line field standing on its own in a form: the card fill with no border, and an ink
 * ring while it has focus. The ring's width is always reserved, so focusing never moves the text.
 */
export function FormField({ onFocus, onBlur, ...props }: Omit<TextInputProps, "style">) {
  const tokens = useMobileTokens();
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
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
        paddingVertical: 0,
        backgroundColor: tokens.card,
        color: tokens.foreground,
        // No line height: Android draws a single-line field's text off centre with one.
        fontSize: typeScale.body.fontSize,
      }}
    />
  );
}
