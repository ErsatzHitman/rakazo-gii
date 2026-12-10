import type { ModelMark } from "@rakazo/core";
import type { ComponentProps } from "react";
import { StyleSheet, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { iconSize, shape } from "../../lib/appearance/shape";
import { native, useThemedStyles } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";
import { ModelMarkIcon } from "./model-mark";

/**
 * The 40pt tile a model or provider row starts with: the maker's mark, a chip glyph for a maker
 * without one, or the given outline glyph. Decorative, since the row's title already names it.
 */
export function ModelTile({
  mark,
  glyph,
}: {
  mark?: ModelMark;
  glyph?: Pick<ComponentProps<typeof NativeSymbol>, "ios" | "android">;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.tile}
    >
      {glyph ? (
        <NativeSymbol
          ios={glyph.ios}
          android={glyph.android}
          size={iconSize.circle}
          color={native.label}
        />
      ) : (
        <ModelMarkIcon mark={mark} size={iconSize.circle} color={native.label} />
      )}
    </View>
  );
}

/** The plus that starts a row adding an item to the list above it, as wide as a tile. */
export function AddRowMark() {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.slot}>
      <NativeSymbol ios="plus" android="add" size={iconSize.row} color={native.label} />
    </View>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    slot: { ...shape.tile, alignItems: "center", justifyContent: "center" },
    tile: {
      ...shape.tile,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
      backgroundColor: tokens.glassFill,
    },
  });
}
