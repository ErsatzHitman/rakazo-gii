import { typeScale } from "@rakazo/ui-tokens";
import type { ReactElement, ReactNode } from "react";
import { cloneElement, useContext, useState } from "react";
import type { ViewProps } from "react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { shape } from "../../lib/appearance/shape";
import { native, useResolvedAppearance, useThemedStyles } from "../../lib/native/native";
import { menuChoice } from "../menus/menu-choice";
import { MenuView } from "../menus/menu-view";
import { NativeSymbol } from "../native/native-symbol";
import {
  COMPACT_GAP,
  COMPACT_INSET,
  LeadingWidthContext,
  ROW_GAP,
  useStackedSettings,
} from "../settings/leading-width";
import { Chevron } from "./row-accessories";

export type MenuPickerChoice = {
  key: string;
  label: string;
  /** An action shown in red, such as removing the item the row picks for. */
  destructive?: boolean;
  /** Shown but not choosable. */
  disabled?: boolean;
};

/** Native choice menu shared by rows with different layouts. */
export function MenuPickerMenu({
  label,
  choices,
  value,
  onChange,
  disabled = false,
  children,
}: {
  label: string;
  choices: readonly MenuPickerChoice[];
  value: string;
  onChange: (key: string) => void;
  disabled?: boolean;
  children: ReactElement<ViewProps>;
}) {
  const colorScheme = useResolvedAppearance();
  // Native menu hosts size to their contents, so measure outside the host.
  const [width, setWidth] = useState<number>();
  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={menuStyles.fullWidth}
      pointerEvents={disabled ? "none" : "auto"}
      accessibilityState={{ disabled }}
    >
      <MenuView
        style={menuStyles.fullWidth}
        actions={[
          ...choices
            .filter((choice) => !choice.destructive)
            .map((choice) => ({
              // MenuView reports an empty id as the title, so prefix keys to keep "" distinct.
              id: `choice:${choice.key}`,
              title: choice.label,
              ...menuChoice(choice.key === value),
              attributes: { disabled: disabled || choice.disabled },
            })),
          // Destructive choices are actions, not values: their own section, without a checkmark.
          ...destructive(choices, disabled),
        ]}
        colorScheme={colorScheme}
        onPressAction={(event) => {
          const id = event.nativeEvent.event;
          if (!disabled && id.startsWith("choice:")) onChange(id.slice("choice:".length));
        }}
        title={label}
      >
        {cloneElement(children, {
          style: [children.props.style, menuStyles.fullWidth, { width }],
          accessibilityState: {
            ...children.props.accessibilityState,
            disabled: disabled || children.props.accessibilityState?.disabled,
          },
        })}
      </MenuView>
    </View>
  );
}

function destructive(choices: readonly MenuPickerChoice[], disabled: boolean) {
  const actions = choices
    .filter((choice) => choice.destructive)
    .map((choice) => ({
      id: `choice:${choice.key}`,
      title: choice.label,
      image: "minus.circle" as const,
      attributes: { disabled: disabled || choice.disabled, destructive: true },
    }));
  return actions.length
    ? [{ id: "destructive", title: "", displayInline: true, subactions: actions }]
    : [];
}

const menuStyles = StyleSheet.create({
  fullWidth: { alignSelf: "stretch" },
});

/**
 * A list row that opens a native menu of choices; the current one carries the system checkmark.
 * With `onPress` it pushes a list instead, for choices too many for a menu. A `leading` mark
 * sits in the same column as a `SettingsRow`'s, so the rows of a group line up.
 */
export function MenuPicker({
  label,
  choices,
  value,
  placeholder,
  menuTitle,
  onChange,
  onPress,
  divider = false,
  plain = false,
  showLabel = true,
  disabled = false,
  leading,
}: {
  label: string;
  choices: readonly MenuPickerChoice[];
  value: string;
  placeholder?: string;
  menuTitle?: string;
  onChange: (key: string) => void;
  onPress?: () => void;
  divider?: boolean;
  plain?: boolean;
  showLabel?: boolean;
  disabled?: boolean;
  leading?: ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  const leadingWidth = useContext(LeadingWidthContext);
  const stacked = useStackedSettings() && showLabel;
  const rowStyle = [
    styles.row,
    leading ? styles.ledRow : null,
    stacked && styles.compactRow,
    plain && styles.plainRow,
  ];
  const current =
    choices.find((choice) => choice.key === value)?.label ?? placeholder ?? choices[0]?.label ?? "";
  const row = {
    accessibilityLabel: label,
    accessibilityRole: "button",
    accessibilityValue: { text: current },
    accessible: true,
  } as const;
  const content = (
    <>
      {leading ? <View style={[styles.leading, { minWidth: leadingWidth }]}>{leading}</View> : null}
      <View style={[styles.labels, !stacked && styles.inlineLabels]}>
        {showLabel ? (
          <Text style={[styles.label, !stacked && styles.inlineLabel, plain && styles.plainText]}>
            {label}
          </Text>
        ) : null}
        <Text
          style={[
            styles.value,
            !stacked && styles.inlineValue,
            plain && styles.plainText,
            !showLabel && styles.leadingValue,
          ]}
        >
          {current}
        </Text>
      </View>
      {onPress ? (
        <Chevron />
      ) : (
        <NativeSymbol
          android="chevron-expand"
          color={native.tertiaryLabel}
          ios="chevron.up.chevron.down"
          size={16}
          weight="semibold"
        />
      )}
    </>
  );
  if (onPress) {
    return (
      <Pressable
        {...row}
        onPress={onPress}
        style={({ pressed }) => [rowStyle, divider && styles.divider, pressed && styles.pressed]}
      >
        {content}
      </Pressable>
    );
  }
  const menu = (
    <MenuPickerMenu
      choices={choices}
      disabled={disabled}
      label={menuTitle ?? label}
      onChange={onChange}
      value={value}
    >
      <View {...row} style={[rowStyle, disabled && styles.disabled]}>
        {content}
      </View>
    </MenuPickerMenu>
  );
  return divider ? <View style={styles.divider}>{menu}</View> : menu;
}

function createStyles() {
  return StyleSheet.create({
    row: {
      ...shape.row,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    plainRow: { paddingHorizontal: 0, minHeight: 44 },
    ledRow: { gap: ROW_GAP },
    compactRow: { paddingHorizontal: COMPACT_INSET, gap: COMPACT_GAP },
    leading: { alignItems: "center", justifyContent: "center" },
    divider: {
      borderTopWidth: StyleSheet.hairlineWidth * 2,
      borderTopColor: native.separator,
    },
    labels: { flex: 1, minWidth: 0, gap: 3, paddingVertical: 10 },
    inlineLabels: { flexDirection: "row", alignItems: "center", gap: 8 },
    inlineLabel: { maxWidth: "55%" },
    label: {
      color: native.label,
      ...typeScale.body,
    },
    value: {
      color: native.secondaryLabel,
      ...typeScale.secondary,
    },
    inlineValue: { flex: 1, textAlign: "right" },
    plainText: { color: native.label, ...typeScale.secondary, fontWeight: "500" },
    leadingValue: { textAlign: "left" },
    pressed: {
      backgroundColor: native.fillPressed,
    },
    disabled: { opacity: 0.4 },
  });
}
