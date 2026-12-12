import { mobileLayout, touchTarget } from "@rakazo/ui-tokens/layout";
import type { ViewStyle } from "react-native";

const { radius } = mobileLayout;

function circle(size: number) {
  return { width: size, height: size, borderRadius: size / 2 };
}

function rounded(borderRadius: number) {
  return { borderRadius, borderCurve: "continuous" } as const;
}

/**
 * Mobile's sizes and corner radii in points, ready to spread into a style. Containers are few and
 * round generously; controls are circles and pills. Rounded rectangles use iOS's continuous corner
 * (Android ignores `borderCurve`); circles and pills keep a true round.
 */
export const shape = {
  /** A floating glass button: back, close, menu, a header action. */
  circle: circle(touchTarget),
  /** A circle inside a card or the composer: attach, dictate, send. */
  circleCompact: circle(mobileLayout.compactCircle),
  /** The mark of an empty, loading or failed screen. */
  circleLarge: circle(mobileLayout.stateMark),
  /** A card, a grouped list, a catalog row's card, a card in the transcript. */
  card: rounded(radius.card),
  /** A row inside a grouped card. Its hairline separator starts at the text's leading edge. */
  row: { minHeight: mobileLayout.rowHeight, paddingHorizontal: mobileLayout.inset },
  /** An option row inside a card: a choice, an approval's option. */
  option: rounded(radius.option),
  /** The person's message bubble. */
  bubble: { ...rounded(radius.bubble), maxWidth: "82%" },
  /** The composer's card around the text and its tool row. */
  composer: rounded(radius.composer),
  /** A sheet's top corners. */
  sheet: {
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderCurve: "continuous",
  },
  /** A dialog floating over the page. */
  dialog: rounded(radius.dialog),
  /** A text field on the card fill, without a border; focus draws `fieldFocusRing` in ink. */
  field: { minHeight: mobileLayout.fieldHeight, ...rounded(radius.field) },
  /** A full-width primary action: an ink pill. */
  button: { minHeight: mobileLayout.fieldHeight, borderRadius: mobileLayout.fieldHeight / 2 },
  /** A logo or type symbol at the start of a row. */
  tile: { width: mobileLayout.tile, height: mobileLayout.tile, ...rounded(radius.tile) },
  /** A chip, a status pill, a search pill: rounds by half its height, whatever that is. */
  pill: { borderRadius: 999 },
} as const satisfies Record<string, ViewStyle>;

/** The ink ring a focused field draws, in points. */
export const fieldFocusRing = 1.5;

/** Icon sizes: a glyph in a row, and one inside a circle button. */
export const iconSize = { row: 22, circle: 20 } as const;
