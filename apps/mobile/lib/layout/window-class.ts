export type WindowClass = "compact" | "medium" | "expanded";

const MEDIUM_MIN_WIDTH = 600;
const EXPANDED_MIN_WIDTH = 840;

/** Width left for content once the system bars on either side are taken out. */
export function usableWidth(width: number, insets: { left: number; right: number }): number {
  return width - insets.left - insets.right;
}

/** Window size class from the usable width: compact below 600, medium below 840, else expanded. */
export function windowClassOf(usable: number): WindowClass {
  if (usable >= EXPANDED_MIN_WIDTH) return "expanded";
  if (usable >= MEDIUM_MIN_WIDTH) return "medium";
  return "compact";
}
