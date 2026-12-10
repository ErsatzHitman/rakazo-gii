import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { useRef } from "react";
import type { TextInputInstance } from "react-native";
import { Platform, Pressable, StyleSheet, TextInput, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import { native, useResolvedAppearance, useThemedStyles } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";

/** The search pill above a list: a magnifier, the field, and a clear button while it has text. */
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
  const field = useRef<TextInputInstance>(null);
  return (
    <View style={styles.pill}>
      <NativeSymbol
        ios="magnifyingglass"
        android="search"
        size={17}
        color={native.secondaryLabel}
      />
      <TextInput
        ref={field}
        accessibilityLabel={t`Search`}
        placeholder={t`Search`}
        placeholderTextColor={native.secondaryLabel}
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
          hitSlop={8}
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
    pill: {
      ...shape.pill,
      minHeight: 44,
      paddingStart: 14,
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
      paddingVertical: 10,
    },
    clear: { minWidth: 28, minHeight: 28, alignItems: "center", justifyContent: "center" },
  });
}
