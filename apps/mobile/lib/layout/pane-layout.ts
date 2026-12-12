import { createContext, useContext } from "react";
import { useWindowDimensions } from "react-native";

export type PaneLayout = {
  width: number;
  start: number;
  /** The menu is a sidebar beside the pane instead of a drawer over it. */
  persistent: boolean;
  /** Side padding a window-wide modal needs to stay inside the pane's half of the window. */
  sheet: { left: number; right: number };
};

export const PaneLayoutContext = createContext<PaneLayout | null>(null);

export function usePaneLayout() {
  return useContext(PaneLayoutContext);
}

/** The pane's width, or null outside the shell. Never reads the window. */
export function useContentWidth() {
  return usePaneLayout()?.width ?? null;
}

/** The pane's width, or the window's outside the shell. */
export function usePaneWidth() {
  const pane = usePaneLayout();
  const window = useWindowDimensions();
  return pane?.width ?? window.width;
}

/** iOS draws these presentations itself, at a size that has nothing to do with the pane. */
export function systemSizedPresentation(os: string, presentation: string | undefined) {
  return (
    os === "ios" &&
    (presentation === "modal" ||
      presentation === "pageSheet" ||
      presentation === "formSheet" ||
      presentation === "containedModal")
  );
}
