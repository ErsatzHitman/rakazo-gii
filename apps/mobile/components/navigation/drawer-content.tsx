import { useLingui } from "@lingui/react/macro";
import { hasLab } from "@rakazo/contracts";
import { accountDisplay } from "@rakazo/core";
import { fontWeight, typeScale } from "@rakazo/ui-tokens";
import { useQuery } from "@tanstack/react-query";
import type { Href } from "expo-router";
import { usePathname, useRouter } from "expo-router";
import type { ComponentProps } from "react";
import { useEffect, useRef } from "react";
import type { PressableInstance, ViewStyle } from "react-native";
import { AccessibilityInfo, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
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
import { glassFallbackStyle } from "../native/glass-surface-style";
import { NativeSymbol } from "../native/native-symbol";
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

/** The floating row at the drawer's foot: its height, so the list scrolls clear of it. */
const FOOTER_HEIGHT = shape.circle.height + 24;

/** The drawer's outer margin: identity, switcher and rows all sit in the same band. */
const OUTER_MARGIN = 12;

/**
 * What the navigation drawer holds: who is signed in, where the conversation is
 * (Space, organization, server), the places to go, and Settings and Search at its foot.
 */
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
  const accountDetail = me?.email && me.email !== account.label ? me.email : undefined;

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
        contentContainerStyle={{
          paddingTop: insets.top + 8,
          paddingBottom: insets.bottom + FOOTER_HEIGHT + 16,
        }}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.identity}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={account.label}
            testID="drawer-account"
            onPress={() => open("/account")}
            style={styles.identityButton}
          >
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={styles.avatar}
            >
              {account.initial ? (
                <Text allowFontScaling={false} style={styles.initial}>
                  {account.initial}
                </Text>
              ) : (
                <NativeSymbol
                  ios="person"
                  android="person-circle-outline"
                  size={iconSize.circle}
                  color={tokens.sidebarForeground}
                />
              )}
            </View>
            <View style={styles.identityText}>
              <Text numberOfLines={1} style={styles.name}>
                {account.label}
              </Text>
              {accountDetail ? (
                <Text numberOfLines={1} ellipsizeMode="middle" style={styles.detail}>
                  {accountDetail}
                </Text>
              ) : null}
            </View>
          </PressableScale>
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
          <Switcher menu={home.menu} width={width - startInset - OUTER_MARGIN * 2} />
        ) : null}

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
                    weight="regular"
                    color={tokens.sidebarForeground}
                  />
                </View>
                <Text
                  numberOfLines={1}
                  style={[styles.rowLabel, selected && styles.rowLabelSelected]}
                >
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
        <GlassIconButton
          accessibilityLabel={t`Settings`}
          testID="drawer-settings"
          ios="gearshape"
          android="settings-outline"
          onPress={() => open("/account")}
        />
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={t`Search`}
          testID="drawer-search"
          onPress={() => open("/search")}
          style={styles.search}
        >
          <NativeSymbol
            ios="magnifyingglass"
            android="search"
            size={iconSize.circle}
            color={tokens.mutedForeground}
          />
          <Text numberOfLines={1} style={styles.searchLabel}>
            {t`Search`}
          </Text>
        </PressableScale>
      </View>
    </View>
  );
}

/**
 * The Space the conversation is in, with the organization and server around it, as one native
 * menu: the same choices the conversation header used to offer.
 */
function Switcher({ menu, width }: { menu: ConversationMenu; width: number }) {
  const { t } = useLingui();
  const appearance = useResolvedAppearance();
  const styles = useThemedStyles(createDrawerStyles);
  const tokens = useMobileTokens();
  return (
    <MenuView
      align="start"
      style={styles.switcherHost}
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
        accessibilityLabel={[menu.title, ...menu.detail].join(", ")}
        accessibilityHint={t`Opens a menu to switch`}
        testID="organization-menu"
        style={[styles.switcher, { width }]}
      >
        <View style={styles.iconSlot}>
          <NativeSymbol
            ios="square.stack"
            android="layers-outline"
            size={iconSize.row}
            weight="regular"
            color={tokens.sidebarForeground}
          />
        </View>
        <View style={styles.identityText}>
          <Text numberOfLines={1} style={styles.switcherTitle}>
            {menu.title}
          </Text>
          {menu.detail.map((detail, index) => (
            <Text
              key={`${index}:${detail}`}
              numberOfLines={1}
              ellipsizeMode="middle"
              style={styles.detail}
            >
              {detail.replace(/^https?:\/\//, "")}
            </Text>
          ))}
        </View>
        <NativeSymbol
          ios="chevron.up.chevron.down"
          android="chevron-expand"
          size={16}
          weight="regular"
          color={tokens.mutedForeground}
        />
      </View>
    </MenuView>
  );
}

/** The glass fill and, in light mode, its soft shadow, without the hairline stroke. */
function borderlessGlass(tokens: ReturnType<typeof mobileTokens>): ViewStyle {
  return { ...glassFallbackStyle(tokens), borderWidth: 0 };
}

function createDrawerStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    panel: { flex: 1, backgroundColor: tokens.sidebar },
    identity: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 64,
      marginHorizontal: OUTER_MARGIN,
      paddingHorizontal: 12,
    },
    identityButton: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minWidth: 0,
    },
    avatar: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: tokens.sidebarAccent,
    },
    initial: { ...typeScale.cardTitle, color: tokens.sidebarForeground },
    identityText: { flex: 1, minWidth: 0 },
    name: { ...typeScale.cardTitle, color: tokens.sidebarForeground },
    detail: { ...typeScale.secondary, color: tokens.mutedForeground },
    iconSlot: { width: 40, alignItems: "center" },
    switcherHost: { alignSelf: "stretch", marginHorizontal: OUTER_MARGIN, marginTop: 8 },
    switcher: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: shape.field.minHeight,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 24,
      borderCurve: "continuous",
    },
    switcherTitle: { ...typeScale.body, color: tokens.sidebarForeground },
    destinations: { marginTop: 20, paddingHorizontal: OUTER_MARGIN, gap: 4 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 48,
      paddingHorizontal: 12,
      borderRadius: 24,
      borderCurve: "continuous",
    },
    rowSelected: { backgroundColor: tokens.sidebarAccent },
    rowLabel: { flex: 1, ...typeScale.body, color: tokens.sidebarForeground },
    rowLabelSelected: { fontWeight: fontWeight.medium },
    footer: {
      position: "absolute",
      start: 0,
      end: 0,
      bottom: 0,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: OUTER_MARGIN,
      paddingTop: 12,
      backgroundColor: tokens.sidebar,
    },
    search: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      height: shape.circle.height,
      paddingHorizontal: 16,
      ...shape.pill,
      ...borderlessGlass(tokens),
    },
    searchLabel: { flex: 1, ...typeScale.body, color: tokens.mutedForeground },
  });
}
