import { useLingui } from "@lingui/react/macro";
import { useMobileTokens } from "../../lib/native/native";
import { PressableScale } from "../ui/pressable-scale";
import { NativeSymbol } from "./native-symbol";

/** The compact close circle (36pt) at the top of a sheet's content, beside its title. */
export const SHEET_CLOSE_SIZE = 36;

export function SheetCloseButton({ onPress }: { onPress: () => void }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={t`Close`}
      onPress={onPress}
      hitSlop={4}
      style={{
        width: SHEET_CLOSE_SIZE,
        height: SHEET_CLOSE_SIZE,
        borderRadius: SHEET_CLOSE_SIZE / 2,
        // The system fill reads on the sheet's own surface in both appearances.
        backgroundColor: tokens.secondary,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <NativeSymbol ios="xmark" android="close" size={16} color={tokens.foreground} />
    </PressableScale>
  );
}
