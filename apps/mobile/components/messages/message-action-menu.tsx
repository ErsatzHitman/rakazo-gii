import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { useState, useSyncExternalStore } from "react";
import {
  I18nManager,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { iconSize, shape } from "../../lib/appearance/shape";
import { usePaneLayout } from "../../lib/layout/pane-layout";
import type { MessageMenuSymbol } from "../../lib/messages/message-context-menu";
import { messageMenuPlacement } from "../../lib/messages/message-menu-placement";
import { hapticImpact } from "../../lib/native/haptics";
import { useMobileTokens } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";
import { messageSymbols } from "./message-menu-symbols";

export type MessageMenuItem = {
  name: MessageMenuSymbol;
  text: string;
  onPress: () => void;
};

export type MessageMenuSpec = {
  reactions: { emoji: string; onPress: () => void }[];
  /** Group related actions together with a single separator between groups. */
  groups: MessageMenuItem[][];
  /** Where the finger was, so the menu opens next to the message. */
  anchor: { x: number; y: number };
};

let current: MessageMenuSpec | null = null;
const listeners = new Set<() => void>();

function setMenu(next: MessageMenuSpec | null) {
  current = next;
  for (const listener of listeners) listener();
}

/** Opens the reaction and action menu for a long-pressed message (Android). */
export function presentMessageMenu(spec: MessageMenuSpec) {
  hapticImpact();
  setMenu(spec);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getMenu = () => current;
const MENU_MAX_WIDTH = 304;

/** Mounted once at the root; draws the menu over everything while one is open. */
export function MessageMenuHost() {
  const menu = useSyncExternalStore(subscribe, getMenu, getMenu);
  const tokens = useMobileTokens();
  const { t } = useLingui();
  const insets = useSafeAreaInsets();
  const pane = usePaneLayout();
  const { width, height, fontScale } = useWindowDimensions();
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  if (!menu) return null;
  const close = () => {
    setSize(null);
    setMenu(null);
  };
  const run = (action: () => void) => {
    close();
    action();
  };
  const { left, top, menuWidth, maxHeight } = messageMenuPlacement({
    width,
    height,
    insets: pane
      ? {
          ...insets,
          left: pane.start + insets.left,
          right: width - pane.start - pane.width + insets.right,
        }
      : insets,
    anchor: menu.anchor,
    measuredHeight: size?.height ?? 0,
    maxWidth: Math.min(360, MENU_MAX_WIDTH * Math.max(1, fontScale)),
  });
  return (
    <Modal transparent visible animationType="fade" statusBarTranslucent onRequestClose={close}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t`Cancel`}
        style={[StyleSheet.absoluteFill, { backgroundColor: tokens.overlay }]}
        onPress={close}
      />
      <View
        onLayout={(event) => setSize(event.nativeEvent.layout)}
        style={{
          position: "absolute",
          start: I18nManager.isRTL ? width - left - menuWidth : left,
          top,
          width: menuWidth,
          opacity: size ? 1 : 0,
          maxHeight,
        }}
      >
        <ScrollView style={{ maxHeight }} bounces={false} contentContainerStyle={{ gap: 8 }}>
          {menu.reactions.length > 0 ? (
            <View
              style={{
                ...shape.card,
                flexDirection: "row",
                flexWrap: "wrap",
                justifyContent: "space-evenly",
                gap: 0,
                padding: 8,
                backgroundColor: tokens.popover,
              }}
            >
              {menu.reactions.map((reaction) => (
                <Pressable
                  key={reaction.emoji}
                  accessibilityRole="button"
                  accessibilityLabel={reaction.emoji}
                  onPress={() => run(reaction.onPress)}
                  style={({ pressed }) => ({
                    ...shape.circle,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: pressed ? tokens.accent : undefined,
                  })}
                >
                  <Text maxFontSizeMultiplier={1.3} style={{ fontSize: 24 }}>
                    {reaction.emoji}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <View
            style={{
              ...shape.card,
              overflow: "hidden",
              backgroundColor: tokens.popover,
              paddingVertical: 8,
            }}
          >
            {menu.groups
              .filter((group) => group.length > 0)
              .map((group, groupIndex) => (
                <View key={`${groupIndex}-${group[0]?.name}`}>
                  {groupIndex > 0 ? (
                    <View
                      style={{
                        marginHorizontal: shape.row.paddingHorizontal,
                        marginVertical: 4,
                        height: StyleSheet.hairlineWidth,
                        backgroundColor: tokens.border,
                      }}
                    />
                  ) : null}
                  {group.map((item) => (
                    <Pressable
                      key={item.name}
                      accessibilityRole="menuitem"
                      accessibilityLabel={item.text}
                      onPress={() => run(item.onPress)}
                      style={({ pressed }) => ({
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 16,
                        paddingStart: shape.row.paddingHorizontal,
                        backgroundColor: pressed ? tokens.accent : undefined,
                      })}
                    >
                      <NativeSymbol
                        {...messageSymbols[item.name]}
                        size={iconSize.row}
                        color={tokens.secondaryForeground}
                      />
                      <View
                        style={{
                          flex: 1,
                          minHeight: 48,
                          justifyContent: "center",
                          paddingEnd: shape.row.paddingHorizontal,
                          paddingVertical: 10,
                        }}
                      >
                        <Text style={{ ...typeScale.body, color: tokens.popoverForeground }}>
                          {item.text}
                        </Text>
                      </View>
                    </Pressable>
                  ))}
                </View>
              ))}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}
