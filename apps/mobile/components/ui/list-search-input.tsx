import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { useRef, useState } from "react";
import type { TextInputInstance } from "react-native";
import { Platform, Pressable, StyleSheet, TextInput, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { dimOnPress } from "../../lib/appearance/press";
import { fieldFocusRing, shape } from "../../lib/appearance/shape";
import { native, useResolvedAppearance, useThemedStyles } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";

/** The search field above a list: a magnifier, the field, and a clear button while it has text. */
export function ListSearchInput({
  query,
  setQuery,
}: {
  query: string;
  setQuery: (query: string) => void;
}) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const appearance = useResolvedAppearance();
  const [focused, setFocused] = useState(false);
  const field = useRef<TextInputInstance>(null);
  return (
    <View style={[styles.box, focused && styles.focused]}>
      <NativeSymbol
        ios="magnifyingglass"
        android="search"
        size={17}
        color={native.secondaryLabel}
      />
      <TextInput
        ref={field}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        accessibilityLabel={t`Search`}
        placeholder={t`Search`}
        placeholderTextColor={native.secondaryLabel}
        cursorColor={mobileTokens().primary}
        value={query}
        onChangeText={setQuery}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        keyboardAppearance={appearance}
        // iOS draws its own clear button; Android gets the one below.
        clearButtonMode="while-editing"
        style={styles.field}
      />
      {Platform.OS !== "ios" && query ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t`Clear`}
          onPress={() => {
            setQuery("");
            field.current?.focus();
          }}
          style={dimOnPress(styles.clear)}
        >
          <NativeSymbol
            ios="xmark.circle.fill"
            android="close-circle"
            size={18}
            color={native.secondaryLabel}
          />
        </Pressable>
      ) : null}
    </View>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    focused: { borderColor: tokens.ring },
    box: {
      ...shape.field,
      borderColor: tokens.input,
      borderWidth: fieldFocusRing,
      paddingStart: 12,
      paddingEnd: 8,
      marginBottom: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: tokens.card,
    },
    field: {
      flex: 1,
      color: native.label,
      fontSize: typeScale.body.fontSize,
      paddingVertical: 8,
    },
    clear: {
      minWidth: shape.circle.width,
      minHeight: shape.circle.height,
      alignItems: "center",
      justifyContent: "center",
    },
  });
}
