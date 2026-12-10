import { MenuView } from "@expo/ui/community/menu";
import type { ComponentProps } from "react";

/**
 * A long-press menu around one row of a `SettingsGroup`. The group starts the hairline under a
 * row past its leading mark by reading its direct child's `leading`, so a wrapped row that starts
 * with a mark passes `leading` here too.
 */
export function RowMenu({
  leading: _leading,
  ...props
}: ComponentProps<typeof MenuView> & { leading?: boolean }) {
  return <MenuView {...props} />;
}
