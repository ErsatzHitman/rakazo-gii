import type { ModelMark } from "@rakazo/core";
import type { ComponentProps } from "react";
import { StyleSheet, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { iconSize, shape } from "../../lib/appearance/shape";
import { native, useThemedStyles } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";
import { ModelMarkIcon } from "./model-mark";

/**
 * The 40pt tile a model or provider row starts with: the maker's mark, or a chip glyph for a
 * maker without one. Decorative, since the row's title already names it.
 */
export function ModelTile({ mark }: { mark?: ModelMark }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.tile}
    >
      <ModelMarkIcon mark={mark} size={iconSize.circle} color={native.label} />
    </View>
  );
}

/** A row's leading outline glyph in ink, lined up with the tiles and marks of its group. */
export function RowGlyph({
  ios,
  android,
}: Pick<ComponentProps<typeof NativeSymbol>, "ios" | "android">) {
  return <NativeSymbol ios={ios} android={android} size={iconSize.row} color={native.label} />;
}

/** The plus that starts a row adding an item to the list above it. */
export function AddRowMark() {
  return <RowGlyph ios="plus" android="add" />;
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    tile: {
      ...shape.tile,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
      backgroundColor: tokens.glassFill,
    },
  });
}
