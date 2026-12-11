/** The drawer is as wide as most of the window, up to a comfortable reading width. */
export function drawerWidth(windowWidth: number): number {
  return Math.min(Math.round(windowWidth * 0.86), 360);
}
