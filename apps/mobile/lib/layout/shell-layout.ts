import { readableGutter, SHEET_COLUMN_WIDTH } from "./adaptive-layout";
import { drawerWidth } from "./drawer-width";
import { bookFold, bookHalf } from "./fold-layout";
import type { FoldRegion } from "./fold-regions";
import { usableWidth, windowClassOf } from "./window-class";

export type Insets = { top: number; right: number; bottom: number; left: number };

export type ShellLayoutInput = {
  width: number;
  height: number;
  insets: Insets;
  regions: FoldRegion[];
  rtl: boolean;
  sidebarAllowed: boolean;
};

/** Every `start` is the physical x of the left edge, whatever the writing direction. */
export type ShellLayout = {
  sidebar: { persistent: boolean; width: number; startInset: number };
  pane: { start: number; width: number; insets: Insets };
  sheet: { left: number; right: number };
};

type Span = { start: number; end: number };

const SPLIT_MIN_HEIGHT = 480;
const CONTENT_MIN_WIDTH = 400;
const MEDIUM_SIDEBAR_WIDTH = 260;
const SIDEBAR_MIN_WIDTH = 240;
const BOOK_SPLIT_MIN_HALF = 280;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** The sidebar takes a strip from the side the menu starts on, status bar column included. */
function flatSplit(width: number, height: number, insets: Insets, rtl: boolean) {
  const usable = usableWidth(width, insets);
  const windowClass = windowClassOf(usable);
  if (height < SPLIT_MIN_HEIGHT || windowClass === "compact") return null;
  if (windowClass === "medium" && usable - MEDIUM_SIDEBAR_WIDTH < CONTENT_MIN_WIDTH) return null;
  const preferred =
    windowClass === "medium" ? MEDIUM_SIDEBAR_WIDTH : Math.min(380, Math.max(300, usable / 3));
  const content = clamp(preferred, SIDEBAR_MIN_WIDTH, usable - CONTENT_MIN_WIDTH);
  return rtl
    ? {
        sidebar: { start: width - content - insets.right, end: width },
        pane: { start: 0, end: width - content - insets.right },
      }
    : {
        sidebar: { start: 0, end: content + insets.left },
        pane: { start: content + insets.left, end: width },
      };
}

/** The sidebar fills one half of a book fold and the pane the other. */
function bookSplit(width: number, insets: Insets, band: Span, rtl: boolean) {
  const left = { span: { start: 0, end: band.start }, room: band.start - insets.left };
  const right = { span: { start: band.end, end: width }, room: width - band.end - insets.right };
  const [sidebar, pane] = rtl ? [right, left] : [left, right];
  if (Math.min(sidebar.room, pane.room) < BOOK_SPLIT_MIN_HALF) return null;
  return { sidebar: sidebar.span, pane: pane.span };
}

/** Side padding for a window-wide modal: inside the larger half beside a fold, column centred. */
function sheetPadding(width: number, insets: Insets, band: Span | null, rtl: boolean) {
  const half = band ? bookHalf(width, insets, band, rtl) : null;
  const start = Math.max(half?.start ?? 0, insets.left);
  const end = Math.min(half?.end ?? width, width - insets.right);
  const gutter = readableGutter(end - start, 0, SHEET_COLUMN_WIDTH);
  return { left: start + gutter, right: width - end + gutter };
}

export function shellLayout({
  width,
  height,
  insets,
  regions,
  rtl,
  sidebarAllowed,
}: ShellLayoutInput): ShellLayout {
  const band = bookFold(width, height, regions);
  const sheet = sheetPadding(width, insets, band, rtl);
  const sidebarEdge = rtl ? "right" : "left";
  const startInset = insets[sidebarEdge];
  const paneInsets = { ...insets, [sidebarEdge]: 0 };

  const split = !sidebarAllowed
    ? null
    : (band && bookSplit(width, insets, band, rtl)) || flatSplit(width, height, insets, rtl);
  if (split) {
    return {
      sidebar: {
        persistent: true,
        width: split.sidebar.end - split.sidebar.start,
        startInset,
      },
      pane: {
        start: split.pane.start,
        width: split.pane.end - split.pane.start,
        insets: paneInsets,
      },
      sheet,
    };
  }

  const sidebar = { persistent: false, width: drawerWidth(width), startInset };
  const half = !sidebarAllowed && band ? bookHalf(width, insets, band, rtl) : null;
  if (half && band) {
    const faceBand = half.end === band.start ? "right" : "left";
    return {
      sidebar,
      pane: {
        start: half.start,
        width: half.end - half.start,
        insets: { ...insets, [faceBand]: 0 },
      },
      sheet,
    };
  }
  return { sidebar, pane: { start: 0, width, insets }, sheet };
}
