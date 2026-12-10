import { useState } from "react";
import type { ColorValue } from "react-native";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { fieldFocusRing, shape } from "../../lib/appearance/shape";
import { useMobileTokens } from "../../lib/native/native";

const styles = StyleSheet.create({
  multilineField: {
    minHeight: 98,
    fontSize: 14,
    lineHeight: 22,
    padding: 16,
    textAlignVertical: "top",
  },
});

/**
 * A multiline field that grows with its text: a noninteractive copy gives loaded and edited
 * content its full intrinsic height. With its own `backgroundColor` it is a standalone field and
 * draws an ink ring while focused; without one it is the content of the card around it.
 */
export function GrowingTextInput({
  label,
  value,
  onChangeText,
  maxLength,
  placeholder,
  backgroundColor,
  inset = 16,
  fontSize = 14,
  editable,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  maxLength?: number;
  placeholder?: string;
  backgroundColor?: ColorValue;
  inset?: number;
  fontSize?: number;
  editable?: boolean;
}) {
  const tokens = useMobileTokens();
  const [focused, setFocused] = useState(false);
  const standalone = backgroundColor !== undefined;
  // The ring's width is always reserved, so focusing never moves the text.
  const padding = standalone ? Math.max(0, inset - fieldFocusRing) : inset;
  return (
    <View
      style={[
        { borderRadius: shape.field.borderRadius, borderCurve: "continuous", backgroundColor },
        standalone && {
          borderWidth: fieldFocusRing,
          borderColor: focused ? tokens.foreground : "transparent",
        },
      ]}
    >
      <Text
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.multilineField, { fontSize, padding, opacity: 0 }]}
      >
        {`${value || placeholder || ""}​`}
      </Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        maxLength={maxLength}
        editable={editable}
        placeholder={placeholder}
        placeholderTextColor={tokens.faintForeground}
        cursorColor={tokens.foreground}
        multiline
        scrollEnabled={false}
        style={[
          styles.multilineField,
          {
            color: tokens.foreground,
            fontSize,
            padding,
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
          },
        ]}
      />
    </View>
  );
}
