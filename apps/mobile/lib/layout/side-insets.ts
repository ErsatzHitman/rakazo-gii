import { I18nManager, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { readableGutters } from "./adaptive-layout";
import { useContentWidth, usePaneLayout } from "./pane-layout";

/**
 * Scroll view padding that keeps content clear of side bars, cutouts and the iPhone Duo outer
 * display's status bar while the background still runs edge to edge. Inside the shell a pane
 * wider than the readable column also centres that column.
 */
export function useSideInsets() {
  const insets = useSafeAreaInsets();
  const paneWidth = useContentWidth();
  if (paneWidth === null) return { paddingLeft: insets.left, paddingRight: insets.right };
  const gutters = readableGutters(paneWidth, insets);
  return { paddingLeft: gutters.left, paddingRight: gutters.right };
}

/**
 * Padding for a page sheet's root view. iOS page sheets already clear the notch, while Android
 * modals are full-screen. The sides keep the header buttons and fields clear of cutouts and of
 * the iPhone Duo outer display's status bar, which runs down one edge with the sheet beside it.
 * An Android modal is its own window, so inside the shell its sides come from the pane layout:
 * clear of a fold, with a wide window's column centred. Express the physical edges as logical
 * padding so they remain on their measured sides even when React Native mirrors left and right.
 */
export function useSheetPadding() {
  const insets = useSafeAreaInsets();
  const paneSheet = usePaneLayout()?.sheet;
  const sides = Platform.OS === "android" && paneSheet ? paneSheet : insets;
  const { isRTL } = I18nManager;
  return {
    paddingTop: Platform.OS === "ios" ? 12 : insets.top + 12,
    paddingBottom: insets.bottom,
    paddingStart: isRTL ? sides.right : sides.left,
    paddingEnd: isRTL ? sides.left : sides.right,
  };
}
