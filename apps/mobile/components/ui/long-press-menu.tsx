import type { MenuComponentRef } from "@expo/ui/community/menu";
import type { ReactNode } from "react";
import { useRef, useState } from "react";
import { Platform, View } from "react-native";
import type { MenuProps } from "../menus/menu-view";
import { MenuView } from "../menus/menu-view";

type LongPressMenuProps = Omit<MenuProps, "children" | "shouldOpenOnLongPress"> & {
  /** Pass `onLongPress` to the row's own pressable. */
  children: (onLongPress: (() => void) | undefined) => ReactNode;
  /**
   * Read by `SettingsGroup`, which draws the separator under a row at its text when the row
   * starts with a mark. The row inside is the one that draws it.
   */
  marked?: boolean;
};

/**
 * A row menu that opens on long press. On Android the menu listens through a wrapping
 * Pressable, which never sees touches a pressable row claims first, so the row opens it.
 * iOS attaches a native context menu and needs no handler.
 */
export function LongPressMenu({ children, marked: _marked, ...props }: LongPressMenuProps) {
  const menu = useRef<MenuComponentRef>(null);
  const [width, setWidth] = useState<number>();
  if (Platform.OS !== "android") {
    return (
      <MenuView ref={menu} shouldOpenOnLongPress {...props}>
        {children(undefined)}
      </MenuView>
    );
  }
  // The Android menu sizes what it wraps to its content, so a row would end at its text.
  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <MenuView ref={menu} shouldOpenOnLongPress {...props}>
        <View style={{ width }}>{children(() => menu.current?.show())}</View>
      </MenuView>
    </View>
  );
}
