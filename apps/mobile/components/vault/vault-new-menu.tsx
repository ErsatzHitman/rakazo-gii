import { MenuView } from "@expo/ui/community/menu";
import { View } from "react-native";
import { iconSize, shape } from "../../lib/appearance/shape";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native/native";
import type { ScreenHeaderMenuProps } from "../../lib/navigation/screen-header";
import { glassFallbackStyle } from "../native/glass-surface-style";
import { NativeSymbol } from "../native/native-symbol";

/**
 * The header's New item menu where the system draws none (Android, iOS before 26): a circular
 * glass plus that opens the kinds to add and Import CSV, which waits while the list is unread.
 */
export function VaultNewMenu({
  label,
  items,
  onSelect,
  importId,
  importDisabled,
}: ScreenHeaderMenuProps & { importId: string; importDisabled: boolean }) {
  const tokens = useMobileTokens();
  const scheme = useResolvedAppearance();
  return (
    <MenuView
      colorScheme={scheme}
      title={label}
      actions={items.map((item) => ({
        id: item.id,
        title: item.label,
        ...(item.id === importId ? { attributes: { disabled: importDisabled } } : {}),
      }))}
      onPressAction={({ nativeEvent }) => onSelect(nativeEvent.event)}
    >
      {/* A plain view: on Android the menu opens from its own Pressable, which a nested
          Pressable would take the touch from. */}
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        style={[
          shape.circle,
          glassFallbackStyle(tokens),
          { alignItems: "center", justifyContent: "center" },
        ]}
      >
        <NativeSymbol ios="plus" android="add" size={iconSize.circle} color={tokens.foreground} />
      </View>
    </MenuView>
  );
}
