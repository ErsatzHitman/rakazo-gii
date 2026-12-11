import { useMemo } from "react";
import { I18nManager, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFoldRegions } from "./fold-regions";
import { shellLayout } from "./shell-layout";

export type ShellSize = { width: number; height: number };

/**
 * The window split into sidebar and pane, stable between renders that change nothing.
 * `measured` is the shell's own laid-out size: after a rotation Android can report the old
 * window dimensions for a while, but the shell's layout already has the new size.
 */
export function useShellLayout(sidebarAllowed: boolean, measured: ShellSize | null = null) {
  const reported = useWindowDimensions();
  const width = measured?.width ?? reported.width;
  const height = measured?.height ?? reported.height;
  const insets = useSafeAreaInsets();
  const regions = useFoldRegions();
  const rtl = I18nManager.isRTL;
  return useMemo(
    () => shellLayout({ width, height, insets, regions, rtl, sidebarAllowed }),
    [width, height, insets, regions, rtl, sidebarAllowed],
  );
}
