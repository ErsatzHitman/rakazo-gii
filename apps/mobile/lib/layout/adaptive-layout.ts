/** Widest the thread and inbox columns grow on an unfolded foldable or a tablet. */
export const READABLE_COLUMN_WIDTH = 720;

/** Widest a standalone form, such as sign-in or plans, grows on a tablet. */
export const FORM_COLUMN_WIDTH = 480;

/** Widest a sheet or dialog grows, matching Material's bottom sheet. */
export const SHEET_COLUMN_WIDTH = 640;

/**
 * Side space that centres a readable column in a wide window. Zero on a phone, unless a
 * display cutout or system bar needs more than the column leaves.
 */
export function readableGutter(
  windowWidth: number,
  edgeInset = 0,
  columnWidth = READABLE_COLUMN_WIDTH,
): number {
  return Math.max(0, edgeInset, (windowWidth - columnWidth) / 2);
}

/** Material already centres the sheet. Keep only the safe edges and fold inset still inside it. */
export function nativeSheetInsets(
  width: number,
  sheet: { left: number; right: number } | undefined,
  rtl: boolean,
) {
  const margin = readableGutter(width, 0, SHEET_COLUMN_WIDTH);
  const left = Math.max(0, (sheet?.left ?? 0) - margin);
  const right = Math.max(0, (sheet?.right ?? 0) - margin);
  return rtl ? { start: right, end: left } : { start: left, end: right };
}

/** Centre in the usable area while preserving each physical safe edge independently. */
export function readableGutters(windowWidth: number, insets: { left: number; right: number }) {
  const extra = readableGutter(windowWidth - insets.left - insets.right);
  return { left: insets.left + extra, right: insets.right + extra };
}
