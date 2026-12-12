import type { BottomSheetProps } from "@expo/ui/community/bottom-sheet";
import type { ComponentType, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import {
  I18nManager,
  Keyboard,
  Platform,
  ScrollView,
  useWindowDimensions,
  View,
} from "react-native";
import { nativeSheetInsets, SHEET_COLUMN_WIDTH } from "../../lib/layout/adaptive-layout";
import { usePaneLayout } from "../../lib/layout/pane-layout";
import { isComposeViewAvailable } from "../../lib/native/compose-available";
import { useMobileTokens } from "../../lib/native/native";

const sheetViews = ["HostView", "ModalBottomSheetView", "RNHostView", "SlotView"];
// Loading constructs native adapters, so even preloading must follow the view checks.
let loadedSheet: ComponentType<BottomSheetProps> | null | undefined;
const sheetLoad =
  Platform.OS === "android" && sheetViews.every(isComposeViewAvailable)
    ? import("@expo/ui/community/bottom-sheet").then(
        ({ BottomSheet }) => {
          loadedSheet = BottomSheet;
        },
        () => {
          loadedSheet = null;
        },
      )
    : undefined;
if (!sheetLoad) loadedSheet = null;

export function useNativeSheet() {
  const [Sheet, setSheet] = useState(() => loadedSheet);
  useEffect(() => {
    let active = true;
    void sheetLoad?.then(() => {
      if (active) setSheet(() => loadedSheet);
    });
    return () => {
      active = false;
    };
  }, []);
  return Sheet;
}

export function NativeSheet({
  Sheet,
  children,
  onClose,
  expanded = false,
  label,
}: {
  Sheet: ComponentType<BottomSheetProps>;
  children: ReactNode;
  onClose: () => void;
  expanded?: boolean;
  label?: string;
}) {
  const tokens = useMobileTokens();
  const { width, height } = useWindowDimensions();
  const sides = nativeSheetInsets(width, usePaneLayout()?.sheet, I18nManager.isRTL);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const closed = useRef(false);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (event) =>
      setKeyboardHeight(event.endCoordinates.height),
    );
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  // Reserve the native drag handle and cap hosted content above the IME.
  const maxHeight = Math.max(0, height * 0.9 - keyboardHeight - 48);
  return (
    <Sheet
      enableDynamicSizing
      enablePanDownToClose
      // Material draws the sheet's own rounded top; the adapter takes only its colour.
      backgroundStyle={{ backgroundColor: tokens.dialog }}
      handleComponent={null}
      onClose={() => {
        if (closed.current) return;
        closed.current = true;
        onClose();
      }}
    >
      {/* The adapter lays content out at the window width, so a wide window needs this cap or
          the content overflows the centred sheet and is clipped. */}
      <View
        style={{
          width: Math.min(width, SHEET_COLUMN_WIDTH),
          alignSelf: "center",
          paddingStart: sides.start,
          paddingEnd: sides.end,
        }}
      >
        {/* The community adapter only supports hiding its stock handle. */}
        <View
          accessible={false}
          style={{ alignItems: "center", paddingTop: 12, paddingBottom: 12 }}
        >
          <View
            style={{
              width: 36,
              height: 5,
              borderRadius: 2.5,
              backgroundColor: tokens.mutedForeground,
              opacity: 0.4,
            }}
          />
        </View>
        <View
          accessibilityViewIsModal
          accessibilityLabel={label}
          style={{ maxHeight, height: expanded ? maxHeight : undefined }}
        >
          <ScrollView
            style={{ flexGrow: 0 }}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {children}
          </ScrollView>
        </View>
      </View>
    </Sheet>
  );
}
