import { useMemo } from "react";
import { I18nManager, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFoldRegions } from "./fold-regions";
import { shellLayout } from "./shell-layout";

/** The window split into sidebar and pane, stable between renders that change nothing. */
export function useShellLayout(sidebarAllowed: boolean) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const regions = useFoldRegions();
  const rtl = I18nManager.isRTL;
  return useMemo(
    () => shellLayout({ width, height, insets, regions, rtl, sidebarAllowed }),
    [width, height, insets, regions, rtl, sidebarAllowed],
  );
}
