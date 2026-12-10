import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { radius } from "@rakazo/ui-tokens/layout";
import { StyleSheet, TextInput, View } from "react-native";
import { native, useThemedStyles } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";

export function ListSearchInput({
  query,
  setQuery,
}: {
  query: string;
  setQuery: (query: string) => void;
}) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.field}>
      <NativeSymbol
        ios="magnifyingglass"
        android="search"
        size={19}
        color={native.secondaryLabel}
      />
      <TextInput
        accessibilityLabel={t`Search`}
        placeholder={t`Search`}
        placeholderTextColor={native.secondaryLabel}
        value={query}
        onChangeText={setQuery}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        clearButtonMode="while-editing"
        style={styles.search}
      />
    </View>
  );
}
function createStyles() {
  return StyleSheet.create({
    field: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingStart: 14,
      paddingEnd: 8,
      borderRadius: radius.row,
      backgroundColor: native.groupedCell,
      marginBottom: 16,
    },
    search: {
      flex: 1,
      minWidth: 0,
      minHeight: 48,
      paddingVertical: 10,
      color: native.label,
      ...typeScale.body,
    },
  });
}
