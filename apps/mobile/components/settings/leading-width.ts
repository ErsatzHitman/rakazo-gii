import { createContext } from "react";

/** The column a row's leading mark sits in, so icons (`RowIcon`) line up down a group. */
export const LEADING_COLUMN = 28;
/** Width of the leading column of the group being drawn; a group with 40pt tiles widens it. */
export const LeadingWidthContext = createContext(LEADING_COLUMN);
export const ROW_GAP = 12;
