import type { ComponentPropsWithRef } from "react";
import { useState } from "react";
import { TextInput } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { fieldFocusRing, shape } from "../../lib/appearance/shape";
import { useThemedStyles } from "../../lib/native/native";

/** Embedded editors keep the surrounding row's fill and insets when focus changes. */
export function InlineInput({
  style,
  outlined,
  onFocus,
  onBlur,
  ...props
}: ComponentPropsWithRef<typeof TextInput> & { outlined?: boolean }) {
  const tokens = useThemedStyles(mobileTokens);
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      placeholderTextColor={tokens.mutedForeground}
      cursorColor={tokens.primary}
      {...props}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      style={[
        style,
        outlined && { ...shape.option, borderWidth: 1, borderColor: tokens.input },
        props.editable === false && { color: tokens.mutedForeground },
        focused && {
          ...shape.option,
          outlineWidth: fieldFocusRing,
          outlineOffset: -fieldFocusRing,
          outlineColor: tokens.ring,
        },
      ]}
    />
  );
}
