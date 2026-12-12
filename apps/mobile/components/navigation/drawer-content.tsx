import { useLingui } from "@lingui/react/macro";
import { hasLab } from "@rakazo/contracts";
import { accountDisplay } from "@rakazo/core";
import { fontWeight, typeScale } from "@rakazo/ui-tokens";
import { useQuery } from "@tanstack/react-query";
import type { Href } from "expo-router";
import { usePathname, useRouter } from "expo-router";
import type { ComponentProps } from "react";
import { useEffect, useRef } from "react";
import type { PressableInstance } from "react-native";
import {
  AccessibilityInfo,
  I18nManager,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { mobileTokens } from "../../lib/appearance/appearance";
import { iconSize, shape } from "../../lib/appearance/shape";
import type { ConversationMenu } from "../../lib/chief/use-conversation-menu";
import { useMobileTokens, useResolvedAppearance, useThemedStyles } from "../../lib/native/native";
import type { DrawerHome } from "../../lib/navigation/drawer";
import { closeDrawer } from "../../lib/navigation/drawer";
import { openFromSidebar } from "../../lib/navigation/sidebar-navigation";
import { accountRpcQuery, queryClient, rpcQuery } from "../../lib/query/query";
import { MenuView } from "../menus/menu-view";
import { GlassIconButton } from "../native/glass-icon-button";
import { GlassSurface } from "../native/glass-surface";
import { NativeSymbol } from "../native/native-symbol";
import { AccountAvatar } from "../settings/account-avatar";
import { AppMark } from "../ui/app-mark";
import { PressableScale } from "../ui/pressable-scale";
import type { DrawerDestinationId } from "./drawer-destinations";
import { destinationForPathname, drawerDestinations } from "./drawer-destinations";

type Glyph = Pick<ComponentProps<typeof NativeSymbol>, "ios" | "android">;

const glyphs: Record<DrawerDestinationId, Glyph> = {
  chat: { ios: "bubble.left", android: "chatbubble-outline" },
  specialists: { ios: "person.2", android: "people-outline" },
  board: { ios: "rectangle.split.3x1", android: "grid-outline" },
  meetings: { ios: "video", android: "videocam-outline" },
  routines: { ios: "clock", android: "time-outline" },
  pages: { ios: "doc.richtext", android: "document-text-outline" },
  artifacts: { ios: "folder", android: "folder-outline" },
  integrations: { ios: "puzzlepiece.extension", android: "extension-puzzle-outline" },
};

const OUTER_MARGIN = 12;
const HEADER_GAP = 8;

/** The same destinations and Space switcher in the slide-over menu and the permanent sidebar. */
export function DrawerContent({
  home,
  persistent,
  width,
  startInset,
  focusClose,
}: {
  home: DrawerHome;
  /** The menu sits beside the conversation: it follows the route and has nothing to close. */
  persistent: boolean;
  width: number;
  /** The system's own column on the side the menu starts from. */
  startInset: number;
  focusClose: boolean;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const styles = useThemedStyles(createDrawerStyles);
  const closeButton = useRef<PressableInstance>(null);
  useEffect(() => {
    if (!focusClose || !closeButton.current) return;
    if (Platform.OS === "web") closeButton.current.focus();
    else AccessibilityInfo.sendAccessibilityEvent(closeButton.current, "focus");
  }, [focusClose]);
  const me = useQuery(accountRpcQuery("me"), queryClient).data;
  const botId = home.chief?.id;
  const bot = useQuery(
    { ...rpcQuery("bots/get", { botId: botId ?? "" }), enabled: Boolean(botId) },
    queryClient,
  ).data;
  const account = accountDisplay(me ?? {}, t`Your account`);
  const switcherWidth = width - startInset - OUTER_MARGIN * 2;

  const open = (href: Href | null) => openFromSidebar(router, { href, persistent, pathname });
  const selectedId = persistent ? destinationForPathname(pathname, Platform.OS) : "chat";
  const labels: Record<DrawerDestinationId, string> = {
    chat: t`Chat`,
    specialists: t`Specialists`,
    board: t`Board`,
    meetings: t`Meetings`,
    routines: t`Routines`,
    pages: t`Pages`,
    artifacts: t`Artifacts`,
    integrations: t`Integrations`,
  };
  const destinations = drawerDestinations({
    chief: home.chief && { ...home.chief, meetingsEnabled: Boolean(bot?.meetingsEnabled) },
    specialists: home.specialists,
    board: hasLab(me?.labs, "board"),
  });
  const tokens = useMobileTokens();

  return (
    <View style={styles.panel}>
      <ScrollView
        style={{ paddingStart: startInset }}
        contentContainerStyle={[styles.list, { paddingTop: insets.top + 8 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <View style={styles.brand}>
            <AppMark size={28} />
            <Text style={styles.brandName}>GII Atlas</Text>
          </View>
          {persistent ? null : (
            <GlassIconButton
              ref={closeButton}
              accessibilityLabel={t`Close menu`}
              testID="drawer-close"
              ios="xmark"
              android="close"
              onPress={closeDrawer}
            />
          )}
        </View>

        {home.menu.actions.length > 0 ? (
          <Switcher
            menu={home.menu}
            width={switcherWidth}
            returnToChat={persistent && pathname !== "/" ? () => open(null) : undefined}
          />
        ) : (
          <Text accessibilityRole="header" numberOfLines={2} style={styles.heading}>
            {home.menu.title || home.chief?.name || t`Chat`}
          </Text>
        )}
        <View style={styles.destinations}>
          {destinations.map(({ id, href }) => {
            const selected = id === selectedId;
            return (
              <PressableScale
                key={id}
                accessibilityRole="button"
                accessibilityLabel={labels[id]}
                accessibilityState={selected ? { selected } : undefined}
                testID={`drawer-${id}`}
                onPress={() => open(href)}
                style={[styles.row, selected && styles.rowSelected]}
              >
                <View style={styles.iconSlot}>
                  <NativeSymbol
                    {...glyphs[id]}
                    size={iconSize.row}
                    weight={selected ? "semibold" : "regular"}
                    color={selected ? tokens.link : tokens.mutedForeground}
                  />
                </View>
                <Text style={[styles.rowLabel, selected && styles.rowLabelSelected]}>
                  {labels[id]}
                </Text>
              </PressableScale>
            );
          })}
        </View>
      </ScrollView>
      <View
        style={[
          styles.footer,
          { paddingBottom: insets.bottom + 12, paddingStart: OUTER_MARGIN + startInset },
        ]}
      >
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={t`Settings`}
          accessibilityValue={{ text: account.label }}
          testID="drawer-settings"
          onPress={() => open("/account")}
          style={styles.account}
        >
          <View testID="drawer-account">
            <AccountAvatar label={account.label} size={shape.circleCompact.width} />
          </View>
          <Text numberOfLines={1} ellipsizeMode="middle" style={styles.accountName}>
            {account.label}
          </Text>
          <NativeSymbol
            ios="gearshape"
            android="settings-outline"
            size={iconSize.circle}
            color={tokens.mutedForeground}
          />
        </PressableScale>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={t`Search`}
          testID="drawer-search"
          onPress={() => open("/search")}
        >
          <GlassSurface style={styles.search}>
            <NativeSymbol
              ios="magnifyingglass"
              android="search"
              size={iconSize.circle}
              color={tokens.mutedForeground}
            />
            <Text style={styles.searchLabel}>{t`Search`}</Text>
          </GlassSurface>
        </PressableScale>
      </View>
    </View>
  );
}

function Switcher({
  menu,
  width,
  returnToChat,
}: {
  menu: ConversationMenu;
  width: number;
  returnToChat?: () => void;
}) {
  const { t } = useLingui();
  const appearance = useResolvedAppearance();
  const styles = useThemedStyles(createDrawerStyles);
  const tokens = useMobileTokens();
  const label = [menu.title, ...menu.detail].join(", ");
  const identity = (
    <>
      <View style={styles.switcherTop}>
        <Text numberOfLines={2} style={styles.switcherTitle}>
          {menu.title}
        </Text>
        {returnToChat ? null : (
          <NativeSymbol
            ios="chevron.up.chevron.down"
            android="chevron-expand"
            size={16}
            weight="regular"
            color={tokens.mutedForeground}
          />
        )}
      </View>
      {menu.detail.map((detail) => (
        <Text key={detail} numberOfLines={1} ellipsizeMode="middle" style={styles.detail}>
          {detail.replace(/^https?:\/\//, "")}
        </Text>
      ))}
    </>
  );
  // Switches belong to the focused conversation. A cancelled return must leave no switch pending.
  if (returnToChat) {
    const back = t`Back to chat to switch`;
    return (
      <PressableScale
        testID="drawer-switch-from-chat"
        accessibilityRole="button"
        accessibilityLabel={back}
        accessibilityValue={{ text: label }}
        onPress={returnToChat}
        style={[styles.switcher, { width }]}
      >
        {identity}
        <View style={styles.back}>
          <NativeSymbol
            ios="chevron.backward"
            android={I18nManager.isRTL ? "chevron-forward" : "chevron-back"}
            size={14}
            color={tokens.sidebarForeground}
          />
          <Text style={styles.backLabel}>{back}</Text>
        </View>
      </PressableScale>
    );
  }
  return (
    <MenuView
      align="start"
      style={{ width }}
      actions={[...menu.actions]}
      colorScheme={appearance}
      onPressAction={({ nativeEvent }) => {
        menu.onAction(nativeEvent.event);
        closeDrawer();
      }}
    >
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={t`Opens a menu to switch`}
        testID="organization-menu"
        style={[styles.switcher, { width }]}
      >
        {identity}
      </View>
    </MenuView>
  );
}

function createDrawerStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    panel: { flex: 1, backgroundColor: tokens.sidebar },
    list: { paddingHorizontal: OUTER_MARGIN, gap: 16 },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: HEADER_GAP,
      minHeight: shape.row.minHeight,
    },
    brand: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8, paddingStart: 12 },
    brandName: { flexShrink: 1, ...typeScale.headline, color: tokens.sidebarForeground },
    heading: { ...typeScale.cardTitle, paddingStart: 12, color: tokens.sidebarForeground },
    switcher: {
      minHeight: shape.row.minHeight,
      justifyContent: "center",
      gap: 2,
      paddingStart: 12,
      paddingVertical: 8,
    },
    switcherTop: { flexDirection: "row", alignItems: "center", gap: 8 },
    switcherTitle: { flexShrink: 1, ...typeScale.cardTitle, color: tokens.sidebarForeground },
    back: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4 },
    backLabel: { flexShrink: 1, ...typeScale.label, color: tokens.sidebarForeground },
    detail: { ...typeScale.caption, color: tokens.mutedForeground },
    destinations: { gap: 4, marginBottom: 8 },
    row: {
      ...shape.pill,
      minHeight: shape.circle.height,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 12,
      paddingVertical: 12,
    },
    iconSlot: { width: 24, alignItems: "center" },
    rowSelected: { backgroundColor: tokens.sidebarAccent },
    rowLabel: { flex: 1, ...typeScale.body, color: tokens.sidebarForeground },
    rowLabelSelected: { color: tokens.link, fontWeight: fontWeight.semibold },
    account: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: shape.row.minHeight,
      paddingHorizontal: 12,
      paddingVertical: 8,
      gap: 12,
    },
    accountName: {
      flex: 1,
      ...typeScale.secondary,
      fontWeight: fontWeight.medium,
      color: tokens.sidebarForeground,
    },
    footer: { paddingEnd: OUTER_MARGIN, paddingTop: 4, gap: 8 },
    search: {
      ...shape.pill,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: shape.circle.height,
      paddingHorizontal: shape.row.paddingHorizontal,
      paddingVertical: 8,
    },
    searchLabel: { flex: 1, ...typeScale.body, color: tokens.mutedForeground },
  });
}
