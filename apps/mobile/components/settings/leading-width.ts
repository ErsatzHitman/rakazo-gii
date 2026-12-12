import { createContext } from "react";
import { useWindowDimensions } from "react-native";
import { stacksAtTextScale } from "../../lib/appearance/text-scale";
import { useContentWidth } from "../../lib/layout/pane-layout";

export function useStackedSettings(): boolean {
  const { width, fontScale } = useWindowDimensions();
  const paneWidth = useContentWidth() ?? width;
  // Leave space for a leading mark, two readable labels and a trailing control.
  return stacksAtTextScale(fontScale) || paneWidth < 340 * Math.max(1, fontScale);
}

/** The column a row's leading mark sits in, so icons (`RowIcon`) line up down a group. */
export const LEADING_COLUMN = 28;
/** Width of the leading column of the group being drawn; a group with 40pt tiles widens it. */
export const LeadingWidthContext = createContext(LEADING_COLUMN);
export const ROW_GAP = 12;
/** A row's side inset and mark gap at large text sizes, where rows stack. */
export const COMPACT_INSET = 12;
export const COMPACT_GAP = 8;
