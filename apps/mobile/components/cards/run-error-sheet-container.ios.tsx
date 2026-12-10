import { BottomSheet } from "@expo/ui/community/bottom-sheet";
import type { ReactNode } from "react";
import { shape } from "../../lib/appearance/shape";
import { useMobileTokens } from "../../lib/native/native";

export function RunErrorSheetContainer({
  children,
  onClose,
  expanded,
}: {
  children: ReactNode;
  onClose: () => void;
  expanded: boolean;
}) {
  const tokens = useMobileTokens();
  return (
    <BottomSheet
      snapPoints={expanded ? ["90%"] : undefined}
      enableDynamicSizing
      enablePanDownToClose
      onClose={onClose}
      backgroundStyle={{ ...shape.sheet, backgroundColor: tokens.dialog }}
    >
      {children}
    </BottomSheet>
  );
}
