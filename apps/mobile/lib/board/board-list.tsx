import type { MenuComponentRef } from "@expo/ui/community/menu";
import { useLingui } from "@lingui/react/macro";
import type { Ticket, TicketStatus } from "@rakazo/contracts";
import { TICKET_STATUSES } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { MenuView } from "../../components/menus/menu-view";
import { NativeSymbol } from "../../components/native/native-symbol";
import { useStackedSettings } from "../../components/settings/settings-group";
import { InkRefreshControl } from "../../components/ui/ink-refresh-control";
import { PressableScale } from "../../components/ui/pressable-scale";
import type { ResolvedAppearance } from "../appearance/appearance";
import { shape } from "../appearance/shape";
import { usePaneWidth } from "../layout/pane-layout";
import { useSideInsets } from "../layout/side-insets";
import { native, useResolvedAppearance, useThemedStyles } from "../native/native";
import type { BoardSection } from "./board";
import { boardRefreshFailure, TICKET_STATUS_SYMBOLS, ticketStatusLabel } from "./board";

export type BoardListProps = {
  sections: BoardSection[];
  /** A failed refresh while older tickets are still shown. */
  error: string;
  /** Counts failed loads, so a repeat of the same error is announced again. */
  refreshFailures: number;
  /** A move is saving: no other is offered until it ends. */
  moving?: boolean;
  /** The ticket being moved, the only card drawn dimmed while it saves. */
  movingId?: string;
  onMove: (ticket: Ticket, status: TicketStatus) => void;
  onRefresh: () => Promise<void>;
};

/** A section per column, its name and count above a card per ticket; iOS draws a SwiftUI list. */
export function BoardList({
  sections,
  error,
  refreshFailures,
  moving = false,
  movingId,
  onMove,
  onRefresh,
}: BoardListProps) {
  const styles = useThemedStyles(createStyles);
  const stacked = useStackedSettings();
  const sideInsets = useSideInsets();
  const colorScheme = useResolvedAppearance();
  const [refreshing, setRefreshing] = useState(false);
  const [measuredWidth, setMeasuredWidth] = useState<number>();
  // Until Android measures the sections, the window less the padding already fills the first frame.
  const paneWidth = usePaneWidth();
  const estimatedWidth =
    paneWidth -
    (Number(sideInsets.paddingLeft) || 0) -
    (Number(sideInsets.paddingRight) || 0) -
    (stacked ? 16 : 32);
  const sectionWidth = measuredWidth ?? (estimatedWidth > 0 ? estimatedWidth : undefined);
  // A failed refresh leaves older tickets on screen, so tell screen readers it failed.
  useEffect(() => {
    if (error) AccessibilityInfo.announceForAccessibility(boardRefreshFailure(error));
  }, [error, refreshFailures]);
  return (
    <ScrollView
      style={[styles.screen, sideInsets]}
      contentContainerStyle={[styles.content, stacked && styles.compactContent]}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={
        <InkRefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void onRefresh().finally(() => setRefreshing(false));
          }}
        />
      }
    >
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {boardRefreshFailure(error)}
        </Text>
      ) : null}
      <View
        onLayout={
          Platform.OS === "android"
            ? (event) => setMeasuredWidth(event.nativeEvent.layout.width)
            : undefined
        }
        style={styles.sections}
      >
        {sections.map((section) => (
          <View key={section.status} style={styles.section}>
            <View accessible accessibilityRole="header" style={styles.sectionHeader}>
              <NativeSymbol
                ios={TICKET_STATUS_SYMBOLS[section.status].ios}
                android={TICKET_STATUS_SYMBOLS[section.status].android}
                color={native.tertiaryLabel}
                size={16}
              />
              <Text style={styles.sectionLabel}>{ticketStatusLabel(section.status)}</Text>
              <Text style={styles.sectionCount}>{section.tickets.length}</Text>
            </View>
            {section.tickets.map((ticket) => (
              <TicketMoveCard
                key={ticket.id}
                ticket={ticket}
                colorScheme={colorScheme}
                moving={moving}
                dimmed={ticket.id === movingId}
                onMove={onMove}
                width={sectionWidth}
              />
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

/** A ticket's card: its title, and its reference as a quiet caption under it. */
function TicketCard({
  ticket,
  onPress,
  disabled,
  dimmed,
  muted,
}: {
  ticket: Ticket;
  onPress?: () => void;
  disabled?: boolean;
  dimmed?: boolean;
  /** A finished ticket reads quieter than live work. */
  muted?: boolean;
}) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityHint={t`Move to`}
      accessibilityState={disabled ? { disabled } : undefined}
      disabled={disabled}
      onPress={onPress}
      style={[styles.card, dimmed && styles.dimmed]}
    >
      <View style={styles.ticketCopy}>
        <Text numberOfLines={2} style={[styles.title, muted && styles.mutedTitle]}>
          {ticket.title}
        </Text>
        <Text numberOfLines={1} style={styles.ref}>
          {ticket.ref}
        </Text>
      </View>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.moveMark}
      >
        <NativeSymbol
          ios="chevron.up.chevron.down"
          android="chevron-expand"
          color={native.tertiaryLabel}
          size={18}
        />
      </View>
    </PressableScale>
  );
}

function TicketMoveCard({
  ticket,
  colorScheme,
  moving,
  dimmed,
  onMove,
  width,
}: Pick<BoardListProps, "onMove"> & {
  ticket: Ticket;
  colorScheme: ResolvedAppearance;
  moving: boolean;
  dimmed: boolean;
  width?: number;
}) {
  const { t } = useLingui();
  const menu = useRef<MenuComponentRef>(null);
  // Android's menu host handles pointer input but is not itself accessible.
  const openMenu = Platform.OS === "android" ? () => menu.current?.show() : undefined;
  const muted = ticket.status === "done" || ticket.status === "closed";
  // The menu stays off while a move saves, but the card keeps the width the menu's host gave it.
  if (moving) {
    return (
      <View style={{ width }}>
        <TicketCard ticket={ticket} disabled dimmed={dimmed} muted={muted} />
      </View>
    );
  }
  return (
    <MenuView
      ref={menu}
      actions={TICKET_STATUSES.filter((status) => status !== ticket.status).map((status) => ({
        id: status,
        title: ticketStatusLabel(status),
        image: TICKET_STATUS_SYMBOLS[status].ios,
      }))}
      colorScheme={colorScheme}
      onPressAction={(event) => onMove(ticket, event.nativeEvent.event as TicketStatus)}
      title={t`Move to`}
    >
      {/* Android MenuView measures its trigger at its intrinsic width. Pass the board's width. */}
      <View style={{ width }}>
        <TicketCard ticket={ticket} onPress={openMenu} muted={muted} />
      </View>
    </MenuView>
  );
}

function createStyles() {
  const inset = shape.row.paddingHorizontal;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32, gap: 28 },
    compactContent: { paddingHorizontal: 8 },
    error: { color: native.secondaryLabel, ...typeScale.secondary, paddingHorizontal: inset },
    sections: { gap: 28 },
    section: { gap: 10 },
    sectionHeader: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: inset,
    },
    sectionLabel: {
      flexShrink: 1,
      color: native.label,
      ...typeScale.secondary,
      fontWeight: "600",
    },
    sectionCount: {
      ...shape.pill,
      paddingHorizontal: 8,
      backgroundColor: native.groupedCell,
      color: native.secondaryLabel,
      ...typeScale.footnote,
      fontVariant: ["tabular-nums"],
    },
    card: {
      ...shape.card,
      backgroundColor: native.groupedCell,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: inset,
      paddingVertical: 14,
    },
    ticketCopy: { flex: 1, gap: 4 },
    title: { color: native.label, ...typeScale.cardTitle },
    mutedTitle: { color: native.secondaryLabel },
    moveMark: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
    ref: { color: native.secondaryLabel, ...typeScale.caption, fontVariant: ["tabular-nums"] },
    dimmed: { opacity: 0.6 },
  });
}
