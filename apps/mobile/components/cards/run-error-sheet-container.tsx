import type { ReactElement, ReactNode } from "react";
import { cloneElement, isValidElement } from "react";
import type { ViewProps } from "react-native";
import { I18nManager, Modal, View } from "react-native";
import { usePaneLayout } from "../../lib/layout/pane-layout";
import { useMobileTokens } from "../../lib/native/native";
import { NativeSheet, useNativeSheet } from "../native/native-sheet";

export function RunErrorSheetContainer({
  children,
  onClose,
  expanded,
  label,
}: {
  children: ReactNode;
  onClose: () => void;
  expanded: boolean;
  label?: string;
}) {
  const tokens = useMobileTokens();
  const Sheet = useNativeSheet();
  const sides = usePaneLayout()?.sheet;
  if (Sheet === undefined) return null;
  if (Sheet) {
    return (
      <NativeSheet Sheet={Sheet} onClose={onClose} expanded={expanded} label={label}>
        {isValidElement(children)
          ? cloneElement(children as ReactElement<ViewProps>, {
              style: [
                (children as ReactElement<ViewProps>).props.style,
                { flex: undefined, paddingTop: 0, backgroundColor: tokens.dialog },
              ],
            })
          : children}
      </NativeSheet>
    );
  }
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View
        style={{
          flex: 1,
          backgroundColor: tokens.dialog,
          paddingStart: sides && (I18nManager.isRTL ? sides.right : sides.left),
          paddingEnd: sides && (I18nManager.isRTL ? sides.left : sides.right),
        }}
      >
        {children}
      </View>
    </Modal>
  );
}
