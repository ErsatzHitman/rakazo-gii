import type { ViewStyle } from "react-native";

/**
 * Mobile's sizes and corner radii in points, ready to spread into a style. Containers are few and
 * round generously; controls are circles and pills. Rounded rectangles use iOS's continuous corner
 * (Android ignores `borderCurve`); circles and pills keep a true round.
 */
export const shape = {
  /** A floating glass button: back, close, menu, a header action. */
  circle: { width: 44, height: 44, borderRadius: 22 },
  /** A circle inside a card or the composer: attach, dictate, send. */
  circleCompact: { width: 36, height: 36, borderRadius: 18 },
  /** The mark of an empty, loading or failed screen. */
  circleLarge: { width: 72, height: 72, borderRadius: 36 },
  /** A card, a grouped list, a catalog row's card, a card in the transcript. */
  card: { borderRadius: 22, borderCurve: "continuous" },
  /** A row inside a grouped card. Its hairline separator starts at the text's leading edge. */
  row: { minHeight: 56, paddingHorizontal: 16 },
  /** An option row inside a card: a choice, an approval's option. */
  option: { borderRadius: 14, borderCurve: "continuous" },
  /** The person's message bubble. */
  bubble: { borderRadius: 22, borderCurve: "continuous", maxWidth: "82%" },
  /** The composer's card around the text and its tool row. */
  composer: { borderRadius: 28, borderCurve: "continuous" },
  /** A sheet's top corners. */
  sheet: {
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    borderCurve: "continuous",
  },
  /** A dialog floating over the page. */
  dialog: { borderRadius: 28, borderCurve: "continuous" },
  /** A text field on the card fill, without a border; focus draws `fieldFocusRing` in ink. */
  field: { minHeight: 52, borderRadius: 18, borderCurve: "continuous" },
  /** A full-width primary action: an ink pill. */
  button: { minHeight: 52, borderRadius: 26 },
  /** A logo or type symbol at the start of a row. */
  tile: { width: 40, height: 40, borderRadius: 12, borderCurve: "continuous" },
  /** A chip, a status pill, a search pill: rounds by half its height, whatever that is. */
  pill: { borderRadius: 999 },
} as const satisfies Record<string, ViewStyle>;

/** The ink ring a focused field draws, in points. */
export const fieldFocusRing = 1.5;

/** Icon sizes: a glyph in a row, and one inside a circle button. */
export const iconSize = { row: 22, circle: 20 } as const;
