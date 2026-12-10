import { fontWeight, typeScale } from "@rakazo/ui-tokens";
import { StyleSheet } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { shape } from "../../lib/appearance/shape";
import { native } from "../../lib/native/native";
import { glassFallbackStyle } from "../native/glass-surface-style";

/** A logo or type tile at the start of a catalog row. */
export const LOGO_SIZE = shape.tile.width;
const ROW_GAP = 12;
/** Where a catalog row's text starts, past its tile; separators between rows start there too. */
export const ROW_TEXT_INSET = shape.row.paddingHorizontal + LOGO_SIZE + ROW_GAP;

/** Styles shared by the integrations screen and its parts. */
export function createIntegrationsStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 48, gap: 24 },
    /** A label and the card under it. */
    section: { gap: 8 },
    sectionLabel: { color: native.secondaryLabel, ...typeScale.label, paddingStart: 16 },
    sectionHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingEnd: 16,
    },
    /** One borderless card holding a list of rows. */
    group: { ...shape.card, overflow: "hidden", backgroundColor: native.groupedCell },
    separator: {
      height: StyleSheet.hairlineWidth,
      marginStart: ROW_TEXT_INSET,
      backgroundColor: native.separator,
    },
    /** A row inside a group: tile, title and detail, then its trailing action or state. */
    row: {
      ...shape.row,
      minHeight: 64,
      paddingVertical: 10,
      flexDirection: "row",
      alignItems: "center",
      gap: ROW_GAP,
    },
    rowPressed: { backgroundColor: native.fillPressed },
    rowLink: {
      flex: 1,
      minWidth: 0,
      alignSelf: "stretch",
      flexDirection: "row",
      alignItems: "center",
      gap: ROW_GAP,
    },
    /** A card for a form or a block of controls. */
    card: { ...shape.card, padding: 16, gap: 12, backgroundColor: native.groupedCell },
    stack: { gap: 12 },
    input: {
      ...shape.field,
      backgroundColor: native.groupedCell,
      color: native.label,
      paddingHorizontal: 16,
      fontSize: typeScale.body.fontSize,
    },
    grow: { flex: 1, gap: 2, minWidth: 0 },
    title: { color: native.label, ...typeScale.body, fontWeight: fontWeight.medium },
    secondary: { color: native.secondaryLabel, ...typeScale.secondary },
    inlineLink: {
      color: native.secondaryLabel,
      ...typeScale.secondary,
      fontWeight: fontWeight.medium,
    },
    link: { color: native.secondaryLabel, ...typeScale.secondary, fontWeight: fontWeight.medium },
    error: { color: tokens.destructive, ...typeScale.secondary },
    /** A failure and its Retry, beside the list it is about. */
    errorRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16 },
    dimmed: { opacity: 0.6 },
    connectionStatus: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 },
    chevron: { marginEnd: -2 },
    logoPlaceholder: { ...shape.tile, backgroundColor: native.fillPressed },
    titlePlaceholder: {
      width: "55%",
      height: 14,
      borderRadius: 7,
      backgroundColor: native.fillPressed,
    },
    /** The filter over the browse list: one row on its own card. */
    categoryRow: {
      ...shape.card,
      ...shape.row,
      backgroundColor: native.groupedCell,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    centered: { alignSelf: "center", marginTop: 8 },
    /** A row's trailing action, centred on the row however tall its text grows. */
    rowAction: { alignSelf: "center", flexShrink: 0 },
    // An open app.
    detail: { gap: 24 },
    backPill: {
      ...glassFallbackStyle(tokens),
      ...shape.pill,
      alignSelf: "flex-start",
      minHeight: 40,
      paddingStart: 10,
      paddingEnd: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    backLabel: { color: native.label, ...typeScale.secondary, fontWeight: fontWeight.medium },
    hero: { alignItems: "center", gap: 12, paddingTop: 4 },
    heroTitle: { color: native.label, ...typeScale.title, textAlign: "center" },
    formTitle: { color: native.label, ...typeScale.headline, paddingHorizontal: 4 },
    formActions: { gap: 4, marginTop: 8 },
    accountLabel: {
      flex: 1,
      minHeight: 36,
      paddingVertical: 0,
      color: native.label,
      fontSize: typeScale.body.fontSize,
    },
    accountActions: { flexDirection: "row", alignItems: "center", gap: 12 },
    // Tool permissions.
    toolsToggle: {
      ...shape.row,
      paddingVertical: 10,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    toolRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      minHeight: 44,
    },
    toolsBody: { paddingStart: 16, paddingEnd: 8, paddingBottom: 8, gap: 4 },
    toolSummary: { flex: 1, minWidth: 0, gap: 2 },
    /** A line under a card, lined up with its rows' text. */
    note: { paddingHorizontal: 16 },
    toolPicker: { width: 100 },
    toolName: { color: native.label, ...typeScale.body },
    toolSeparator: {
      height: StyleSheet.hairlineWidth,
      marginStart: shape.row.paddingHorizontal,
      backgroundColor: native.separator,
    },
    /** The header's Add menu where no native bar item draws it: a floating glass circle. */
    addCustom: {
      ...shape.circle,
      ...glassFallbackStyle(tokens),
      marginEnd: 4,
      alignItems: "center",
      justifyContent: "center",
    },
  });
}
