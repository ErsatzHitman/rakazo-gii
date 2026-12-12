import type { ComponentProps, ReactNode } from "react";
import { I18nManager, View } from "react-native";
import { iconSize, shape } from "../../lib/appearance/shape";
import { native, useMobileTokens } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";

/** A glyph in a row: an SF Symbol on iOS and an outline icon on Android. */
export type RowSymbol = Pick<ComponentProps<typeof NativeSymbol>, "ios" | "android">;

/** Trailing disclosure chevron for list rows; points down while a section is expanded. */
export function Chevron({ expanded }: { expanded?: boolean }) {
  return (
    <NativeSymbol
      android={expanded ? "chevron-down" : I18nManager.isRTL ? "chevron-back" : "chevron-forward"}
      color={native.tertiaryLabel}
      ios={expanded ? "chevron.down" : "chevron.right"}
      size={14}
      weight="semibold"
    />
  );
}

/** Trailing mark on the selected row of a list. */
export function Checkmark() {
  const tokens = useMobileTokens();
  return (
    <NativeSymbol
      android="checkmark"
      color={tokens.link}
      ios="checkmark"
      size={17}
      weight="semibold"
    />
  );
}

/**
 * A row's leading glyph. Confirmed and failed results pair a status symbol with its color.
 */
export function RowIcon({
  ios,
  android,
  destructive,
  confirmed,
}: RowSymbol & { destructive?: boolean; confirmed?: boolean }) {
  const tokens = useMobileTokens();
  return (
    <NativeSymbol
      ios={ios}
      android={android}
      color={destructive ? tokens.destructive : confirmed ? tokens.success : tokens.foreground}
      size={iconSize.row}
      weight="regular"
    />
  );
}

/**
 * The 40pt tile a catalog row starts with: a type symbol, or a logo passed as children. It is
 * lifted off the card it sits in, so it reads as one object in both themes.
 */
export function RowTile({ symbol, children }: { symbol?: RowSymbol; children?: ReactNode }) {
  const tokens = useMobileTokens();
  return (
    <View
      style={{
        ...shape.tile,
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        backgroundColor: tokens.glassFill,
      }}
    >
      {symbol ? (
        <NativeSymbol {...symbol} color={tokens.foreground} size={iconSize.row} weight="regular" />
      ) : (
        children
      )}
    </View>
  );
}
