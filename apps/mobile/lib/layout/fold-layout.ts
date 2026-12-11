import type { FoldRegion } from "./fold-regions";

/** Shortest region above or below a tabletop fold worth laying content into. */
const TABLETOP_MIN_HEIGHT = 160;

/** Clear space kept either side of a fold's centre so a control never sits on the crease. */
export const FOLD_AVOIDANCE_BAND = 27;

/** Narrowest half of a book fold worth laying content into. */
const BOOK_MIN_HALF = 240;

type Span = { start: number; end: number };

/** A division frame that is well formed and crosses the window. */
export function crossesWindow(region: FoldRegion, width: number, height: number): boolean {
  return (
    [region.x, region.y, region.width, region.height].every(Number.isFinite) &&
    region.width >= 0 &&
    region.height >= 0 &&
    region.x < width &&
    region.x + region.width > 0 &&
    region.y < height &&
    region.y + region.height > 0
  );
}

/**
 * Propped open like a laptop: what stays above a horizontal fold, and the hinge below it.
 * Null when the window is flat, folded like a book, or a half is too short to use.
 */
export function tabletopLayout(
  width: number,
  height: number,
  regions: FoldRegion[],
): { top: number; gap: number } | null {
  const fold = regions.find(
    (region) =>
      crossesWindow(region, width, height) &&
      region.width > region.height &&
      region.y >= TABLETOP_MIN_HEIGHT &&
      height - region.y - region.height >= TABLETOP_MIN_HEIGHT,
  );
  return fold ? { top: fold.y, gap: fold.height } : null;
}

/**
 * Folded like a book: the horizontal span to keep clear, from the first vertical fold crossing the
 * window. It covers the fold's own frame and a band centred on it, clamped to the window. Null when
 * there is no such fold.
 */
export function bookFold(width: number, height: number, regions: FoldRegion[]): Span | null {
  const fold = regions.find(
    (region) => crossesWindow(region, width, height) && region.height > region.width,
  );
  if (!fold) return null;
  const centre = fold.x + fold.width / 2;
  return {
    start: Math.max(0, Math.min(fold.x, centre - FOLD_AVOIDANCE_BAND / 2)),
    end: Math.min(width, Math.max(fold.x + fold.width, centre + FOLD_AVOIDANCE_BAND / 2)),
  };
}

/**
 * The larger half beside a book fold, as the physical span from the window edge to the band. Halves
 * compare by the room left after their own edge's inset; a tie goes to the half where reading
 * starts. Null when neither half has room.
 */
export function bookHalf(
  width: number,
  insets: { left: number; right: number },
  band: Span,
  rtl: boolean,
): Span | null {
  const left = { span: { start: 0, end: band.start }, room: band.start - insets.left };
  const right = { span: { start: band.end, end: width }, room: width - band.end - insets.right };
  const [first, second] = rtl ? [right, left] : [left, right];
  const larger = second.room > first.room ? second : first;
  return larger.room < BOOK_MIN_HALF ? null : larger.span;
}

/** Height of the inline computer preview: full on a tall window, shrinking so a short one still reaches the controls below. */
export function computerPreviewHeight(windowHeight: number): number {
  return Math.min(360, Math.max(220, windowHeight * 0.6));
}
