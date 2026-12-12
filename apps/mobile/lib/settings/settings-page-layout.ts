import { useContext } from "react";
import { shape } from "../appearance/shape";
import { CallKeyboardContext } from "../calls/call-keyboard-context";

/** During a call the root already moves the whole stack above the keyboard. */
export function useSettingsKeyboard() {
  const rootAvoidsKeyboard = useContext(CallKeyboardContext);
  return {
    automaticallyAdjustKeyboardInsets: !rootAvoidsKeyboard,
    keyboardShouldPersistTaps: "handled",
  } as const;
}

/** Shared scroll rhythm for stacks of groups, including one-off settings editors. */
export const settingsPageContent = {
  paddingHorizontal: shape.row.paddingHorizontal,
  paddingTop: 12,
  paddingBottom: 40,
  gap: 24,
} as const;
