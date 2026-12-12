import { fontWeight, typeScale } from "@rakazo/ui-tokens";
import { touchTarget } from "@rakazo/ui-tokens/layout";
import type { ReactElement, ReactNode } from "react";
import { Children, Fragment, isValidElement, useContext, useState } from "react";
import type { PressableProps, TextInputProps } from "react-native";
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { androidRipple } from "../../lib/appearance/ripple";
import { shape } from "../../lib/appearance/shape";
import { native, useThemedStyles } from "../../lib/native/native";
import { NativeSwitch } from "../native/native-switch";
import { PressableScale } from "../ui/pressable-scale";
import { Chevron } from "../ui/row-accessories";
import {
  COMPACT_GAP,
  COMPACT_INSET,
  LEADING_COLUMN,
  LeadingWidthContext,
  ROW_GAP,
  useStackedSettings,
} from "./leading-width";

export { useStackedSettings };

export function SettingsLabel({ children, leading }: { children: string; leading?: ReactNode }) {
  const styles = useThemedStyles(createSettingsStyles);
  const stacked = useStackedSettings();
  const label = (
    <Text accessibilityRole="header" style={[styles.groupLabel, stacked && styles.compactLabel]}>
      {children}
    </Text>
  );
  if (!leading) return label;
  // A small mark before the label, inside the label's own inset.
  return (
    <View style={[styles.labelRow, stacked && styles.compactLabel]}>
      {leading}
      <Text accessibilityRole="header" style={styles.labelBeside}>
        {children}
      </Text>
    </View>
  );
}

export function SettingsFooter({ children }: { children: string }) {
  const styles = useThemedStyles(createSettingsStyles);
  const stacked = useStackedSettings();
  return <Text style={[styles.footer, stacked && styles.compactLabel]}>{children}</Text>;
}

/** Whether a row starts with an icon or mark, so the separator under it starts at its text. */
function startsWithMark(row: ReactElement): boolean {
  const props = row.props as { leading?: unknown; marked?: unknown; children?: ReactNode };
  if (props.leading || props.marked) return true;
  // A menu may wrap the row to provide native actions.
  return isValidElement(props.children) && startsWithMark(props.children);
}

/**
 * Rows on one raised card, with an optional sentence-case label above it and a footer below.
 * Hairlines between rows start at the text, past any leading icon.
 */
export function SettingsGroup({
  label,
  accessibilityLabel,
  footer,
  leadingWidth = LEADING_COLUMN,
  children,
}: {
  label?: string;
  accessibilityLabel?: string;
  footer?: string;
  /** The width of the leading mark column, for rows that lead with a larger tile. */
  leadingWidth?: number;
  children: ReactNode;
}) {
  const styles = useThemedStyles(createSettingsStyles);
  const stacked = useStackedSettings();
  const rows = Children.toArray(children).filter(isValidElement);
  if (rows.length === 0) return null;
  return (
    <View accessibilityLabel={accessibilityLabel} style={styles.group}>
      {label ? <SettingsLabel>{label}</SettingsLabel> : null}
      <LeadingWidthContext.Provider value={leadingWidth}>
        <View style={styles.card}>
          {rows.map((row, index) => {
            const above = rows[index - 1];
            const besideMark = above ? startsWithMark(above) : false;
            return (
              <Fragment key={row.key}>
                {index > 0 ? (
                  <View
                    style={[
                      styles.separator,
                      stacked && styles.compactSeparator,
                      besideMark && {
                        marginStart: stacked
                          ? COMPACT_INSET + leadingWidth + COMPACT_GAP
                          : shape.row.paddingHorizontal + leadingWidth + ROW_GAP,
                      },
                    ]}
                  />
                ) : null}
                {row}
              </Fragment>
            );
          })}
        </View>
      </LeadingWidthContext.Provider>
      {footer ? <SettingsFooter>{footer}</SettingsFooter> : null}
    </View>
  );
}

/** A native text field using the same insets and growing row height as settings actions. */
export function SettingsInputRow({
  label,
  ...props
}: Omit<TextInputProps, "style"> & { label?: string }) {
  const styles = useThemedStyles(createSettingsStyles);
  const stacked = useStackedSettings();
  const [focused, setFocused] = useState(false);
  const input = (
    <TextInput
      accessibilityLabel={label}
      placeholderTextColor={native.secondaryLabel}
      cursorColor={mobileTokens().primary}
      {...props}
      onFocus={(event) => {
        setFocused(true);
        props.onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        props.onBlur?.(event);
      }}
      style={[styles.row, styles.input, stacked && styles.compactRow, focused && styles.focused]}
    />
  );
  if (!label) return input;
  return (
    <View>
      <Text
        accessibilityElementsHidden
        importantForAccessibility="no"
        style={[styles.groupLabel, styles.inputLabel, stacked && styles.compactLabel]}
      >
        {label}
      </Text>
      {input}
    </View>
  );
}

type SettingsRowProps = Omit<PressableProps, "children" | "style"> & {
  title: string;
  detail?: string;
  value?: string;
  chevron?: "right" | "down";
  prominent?: boolean;
  destructive?: boolean;
  tinted?: boolean;
  dimmed?: boolean;
  /**
   * What the row starts with, in a column that lines up down the group: a `RowIcon`, or an
   * avatar, `RowTile` or logo.
   */
  leading?: ReactNode;
  trailing?: ReactNode;
  /** A fixed-size trailing icon stays at the row edge when text and controls stack. */
  fixedTrailing?: boolean;
  /** The value reads in the primary label colour at a heavier weight, for what the row is about. */
  valueEmphasis?: boolean;
  /** The value reads in the success colour, for a state that is working. */
  valueTone?: "success";
};

function RowLeading({ leading }: { leading?: ReactNode }) {
  const styles = useThemedStyles(createSettingsStyles);
  const leadingWidth = useContext(LeadingWidthContext);
  if (!leading) return null;
  return <View style={[styles.leading, { minWidth: leadingWidth }]}>{leading}</View>;
}

/** The inside of a row: leading mark, title and detail, value, trailing control and chevron. */
function RowContent({
  accessibilityState,
  title,
  detail,
  value,
  chevron,
  prominent,
  destructive,
  tinted,
  leading,
  trailing,
  fixedTrailing,
  valueEmphasis,
  valueTone,
}: SettingsRowProps) {
  const styles = useThemedStyles(createSettingsStyles);
  const stacked = useStackedSettings();
  const selection =
    accessibilityState?.selected !== undefined || accessibilityState?.checked !== undefined;
  const stackTrailing = stacked && !selection && !fixedTrailing;
  const valueText = value ? (
    <Text
      style={[
        styles.value,
        !stacked && styles.inlineValue,
        valueEmphasis && styles.valueEmphasis,
        valueTone === "success" && styles.valueSuccess,
      ]}
    >
      {value}
    </Text>
  ) : null;
  return (
    <>
      <RowLeading leading={leading} />
      <View style={styles.titleColumn}>
        <Text
          style={[
            styles.title,
            prominent && styles.prominent,
            tinted && styles.tinted,
            destructive && styles.destructive,
          ]}
        >
          {title}
        </Text>
        {detail ? (
          <Text numberOfLines={stacked ? undefined : 3} style={styles.detail}>
            {detail}
          </Text>
        ) : null}
        {stacked ? valueText : null}
        {stackTrailing ? trailing : null}
      </View>
      {stacked ? null : valueText}
      {stackTrailing ? null : trailing}
      {chevron ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Chevron expanded={chevron === "down"} />
        </View>
      ) : null}
    </>
  );
}

function readOnlyProps(props: Omit<PressableProps, "children" | "style">) {
  return {
    accessible: props.accessible,
    importantForAccessibility: props.importantForAccessibility,
    accessibilityActions: props.accessibilityActions,
    accessibilityHint: props.accessibilityHint,
    accessibilityLabel: props.accessibilityLabel,
    accessibilityRole: props.accessibilityRole,
    accessibilityState: props.accessibilityState,
    accessibilityValue: props.accessibilityValue,
    onAccessibilityAction: props.onAccessibilityAction,
    testID: props.testID,
  };
}

function defaultRole(props: Omit<PressableProps, "children" | "style">) {
  return props.accessibilityRole ?? (props.role === undefined ? "button" : undefined);
}

/** A row of a `SettingsGroup`. Tapping highlights it (a ripple on Android). */
export function SettingsRow({
  title,
  detail,
  value,
  chevron,
  prominent,
  destructive,
  tinted,
  dimmed,
  leading,
  trailing,
  fixedTrailing,
  valueEmphasis,
  valueTone,
  ...props
}: SettingsRowProps) {
  const styles = useThemedStyles(createSettingsStyles);
  const stacked = useStackedSettings();
  const content = (
    <RowContent
      accessibilityState={props.accessibilityState}
      chevron={chevron}
      destructive={destructive}
      detail={detail}
      leading={leading}
      prominent={prominent}
      tinted={tinted}
      title={title}
      trailing={trailing}
      fixedTrailing={fixedTrailing}
      value={value}
      valueEmphasis={valueEmphasis}
      valueTone={valueTone}
    />
  );
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  if (!props.onPress) {
    return (
      <View
        {...readOnlyProps(props)}
        style={[styles.row, stacked && styles.compactRow, dimmed && styles.dimmed]}
      >
        {content}
      </View>
    );
  }
  return (
    <Pressable
      {...props}
      accessibilityRole={defaultRole(props)}
      android_ripple={androidRipple()}
      onHoverIn={(event) => {
        setHovered(true);
        props.onHoverIn?.(event);
      }}
      onHoverOut={(event) => {
        setHovered(false);
        props.onHoverOut?.(event);
      }}
      onFocus={(event) => {
        setFocused(true);
        props.onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        props.onBlur?.(event);
      }}
      style={({ pressed }) => [
        focused && styles.focused,
        styles.row,
        stacked && styles.compactRow,
        ((hovered && !props.disabled) || (pressed && Platform.OS !== "android")) && styles.pressed,
        dimmed && styles.dimmed,
      ]}
    >
      {content}
    </Pressable>
  );
}

/**
 * A row that is its own card, for list screens where each item stands alone (a routine, a
 * meeting, a catalog entry). Same content props as `SettingsRow`; it shrinks under the finger.
 */
export function CardRow({
  title,
  detail,
  value,
  chevron,
  prominent,
  destructive,
  tinted,
  dimmed,
  leading,
  trailing,
  fixedTrailing,
  valueEmphasis,
  valueTone,
  ...props
}: SettingsRowProps) {
  const styles = useThemedStyles(createSettingsStyles);
  const stacked = useStackedSettings();
  const style = [
    styles.standaloneCard,
    styles.row,
    stacked && styles.compactRow,
    dimmed && styles.dimmed,
  ];
  const content = (
    <RowContent
      accessibilityState={props.accessibilityState}
      chevron={chevron}
      destructive={destructive}
      detail={detail}
      leading={leading}
      prominent={prominent}
      tinted={tinted}
      title={title}
      trailing={trailing}
      fixedTrailing={fixedTrailing}
      value={value}
      valueEmphasis={valueEmphasis}
      valueTone={valueTone}
    />
  );
  if (!props.onPress) {
    return (
      <View {...readOnlyProps(props)} style={style}>
        {content}
      </View>
    );
  }
  return (
    <PressableScale {...props} accessibilityRole={defaultRole(props)} style={style}>
      {content}
    </PressableScale>
  );
}

export function SettingsSwitch({
  label,
  accessibilityLabel,
  detail,
  leading,
  value,
  disabled,
  onChange,
}: {
  label: string;
  accessibilityLabel?: string;
  detail?: string;
  /** A `RowIcon` in the leading column, lined up with the group's other rows. */
  leading?: ReactNode;
  value: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  const styles = useThemedStyles(createSettingsStyles);
  const stacked = useStackedSettings();
  const toggle = (
    <View style={stacked ? styles.stackedSwitch : undefined}>
      <NativeSwitch
        accessibilityHint={detail}
        accessibilityLabel={accessibilityLabel ?? label}
        disabled={disabled}
        onValueChange={onChange}
        value={value}
      />
    </View>
  );
  return (
    <View
      style={[styles.row, !stacked && !detail && styles.switchRow, stacked && styles.compactRow]}
    >
      <RowLeading leading={leading} />
      <View style={styles.titleColumn}>
        <Text style={styles.title}>{label}</Text>
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
        {stacked ? toggle : null}
      </View>
      {stacked ? null : toggle}
    </View>
  );
}

function createSettingsStyles() {
  const tokens = mobileTokens();
  const inset = shape.row.paddingHorizontal;
  return StyleSheet.create({
    group: { gap: 8 },
    groupLabel: {
      color: native.secondaryLabel,
      ...typeScale.label,
      paddingHorizontal: inset,
    },
    inputLabel: { paddingTop: 12 },
    footer: {
      color: native.secondaryLabel,
      ...typeScale.caption,
      paddingHorizontal: inset,
    },
    card: {
      ...shape.card,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: tokens.border,
      overflow: "hidden",
      backgroundColor: native.groupedCell,
    },
    standaloneCard: {
      ...shape.card,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: tokens.border,
      backgroundColor: native.groupedCell,
    },
    separator: {
      // iOS draws sheets scaled down slightly, which makes a one-pixel line fall between
      // pixels and vanish at some offsets. Two pixels always leave at least one visible.
      height: StyleSheet.hairlineWidth * 2,
      marginStart: inset,
      backgroundColor: native.separator,
    },
    row: {
      ...shape.row,
      paddingVertical: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: ROW_GAP,
    },
    leading: { minWidth: LEADING_COLUMN, alignItems: "center", justifyContent: "center" },
    compactLabel: { paddingStart: COMPACT_INSET },
    labelRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingStart: inset },
    labelBeside: { color: native.secondaryLabel, ...typeScale.label, flexShrink: 1 },
    compactSeparator: { marginStart: COMPACT_INSET },
    compactRow: { paddingHorizontal: COMPACT_INSET, gap: COMPACT_GAP },
    switchRow: { paddingVertical: (shape.row.minHeight - touchTarget) / 2 },
    titleColumn: { flex: 1, minWidth: 0, gap: 4 },
    stackedSwitch: { alignSelf: "flex-start", marginTop: 6 },
    title: { color: native.label, ...typeScale.body },
    // No line height: Android draws a single-line field's text off centre with one.
    input: {
      color: native.label,
      fontSize: typeScale.body.fontSize,
      ...shape.field,
      margin: 4,
      paddingHorizontal: inset - 5,
      backgroundColor: tokens.background,
      borderWidth: 1,
      borderColor: tokens.input,
    },
    focused: { outlineColor: tokens.ring, outlineWidth: 2, outlineOffset: -2 },
    prominent: { ...typeScale.headline },
    detail: { color: native.secondaryLabel, ...typeScale.secondary },
    destructive: { color: tokens.destructive },
    tinted: { color: tokens.link, fontWeight: fontWeight.semibold },
    value: {
      flexShrink: 1,
      color: native.secondaryLabel,
      ...typeScale.secondary,
      fontVariant: ["tabular-nums"],
    },
    valueEmphasis: { color: native.label, fontWeight: fontWeight.semibold },
    valueSuccess: { color: tokens.success },
    inlineValue: { maxWidth: "45%", textAlign: "right" },
    pressed: { backgroundColor: native.fillPressed },
    dimmed: { opacity: 0.6 },
  });
}
