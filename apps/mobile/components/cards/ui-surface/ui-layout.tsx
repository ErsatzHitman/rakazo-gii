import { useLingui } from "@lingui/react/macro";
import type { UiItemScope } from "@rakazo/chat-ui/ui-surface";
import { isUiInput, UI_SURFACE_LIMITS } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { shape } from "../../../lib/appearance/shape";
import { NativeSegmentedControl } from "../../native/native-segmented-control";
import { MenuPicker } from "../../ui/menu-picker";
import type { DrawUiChild, UiOf } from "./ui-render-context";
import { useUiRender, useUiText } from "./ui-render-context";

const GAPS = { none: 0, sm: 8, md: 12, lg: 20 } as const;
const ALIGN = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
  stretch: "stretch",
} as const;
const JUSTIFY = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
  between: "space-between",
} as const;

/** Layout components draw their children through `draw`, which keeps the dispatcher in one place. */
type LayoutProps<T extends "Column" | "Row" | "Card" | "Tabs" | "List"> = {
  component: UiOf<T>;
  scope?: UiItemScope;
  draw: DrawUiChild;
};

export function UiColumn({ component, scope, draw }: LayoutProps<"Column">) {
  return (
    <View
      style={{
        gap: GAPS[component.gap ?? "md"],
        alignItems: ALIGN[component.align ?? "stretch"],
      }}
    >
      {component.children.map((id) => draw(id, scope))}
    </View>
  );
}

export function UiRow({ component, scope, draw }: LayoutProps<"Row">) {
  const { state } = useUiRender();
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: component.wrap ? "wrap" : "nowrap",
        gap: GAPS[component.gap ?? "sm"],
        alignItems: ALIGN[component.align ?? "center"],
        justifyContent: JUSTIFY[component.justify ?? "start"],
      }}
    >
      {component.children.map((id) => {
        const child = state.byId.get(id);
        // An input has no width of its own, so it takes its share of the row.
        const grows = child ? isUiInput(child) : false;
        return (
          <View key={id} style={grows ? styles.rowInput : styles.rowItem}>
            {draw(id, scope)}
          </View>
        );
      })}
    </View>
  );
}

/** A panel lifted off the card, so a group inside the surface reads as one. */
export function UiCard({ component, scope, draw }: LayoutProps<"Card">) {
  const { tokens } = useUiRender();
  const title = useUiText(scope)(component.title);
  return (
    <View style={[styles.panel, { backgroundColor: tokens.glassFill }]}>
      {title ? (
        <Text accessibilityRole="header" style={[typeScale.label, { color: tokens.foreground }]}>
          {title}
        </Text>
      ) : null}
      {component.children.map((id) => draw(id, scope))}
    </View>
  );
}

/** Up to four tabs sit in a segmented control; more are chosen from a menu. */
const SEGMENTS_MAX = 4;

export function UiTabs({ component, scope, draw }: LayoutProps<"Tabs">) {
  const { t } = useLingui();
  const text = useUiText(scope);
  const [selected, setSelected] = useState(0);
  const options = component.tabs.map((tab, index) => ({
    value: String(index),
    label: text(tab.label),
  }));
  const shown = component.tabs[Math.min(selected, component.tabs.length - 1)];
  return (
    <View style={styles.tabs}>
      {options.length <= SEGMENTS_MAX ? (
        <NativeSegmentedControl
          accessibilityLabel={t`Tabs`}
          options={options}
          value={String(selected)}
          onChange={(value) => setSelected(Number(value))}
        />
      ) : (
        <MenuPicker
          label={t`Tabs`}
          plain
          showLabel={false}
          choices={options.map((option) => ({ key: option.value, label: option.label }))}
          value={String(selected)}
          onChange={(key) => setSelected(Number(key))}
        />
      )}
      {shown ? draw(shown.child, scope) : null}
    </View>
  );
}

export function UiList({ component, scope, draw }: LayoutProps<"List">) {
  const { state, tokens } = useUiRender();
  const text = useUiText(scope);
  const evaluated = state.evaluate(component.items, scope);
  const items = Array.isArray(evaluated) ? evaluated.slice(0, UI_SURFACE_LIMITS.itemsShown) : [];
  if (items.length === 0) {
    const empty = text(component.empty);
    return empty ? (
      <Text style={[typeScale.secondary, { color: tokens.mutedForeground }]}>{empty}</Text>
    ) : null;
  }
  return (
    <View style={{ gap: GAPS[component.gap ?? "sm"] }}>
      {items.map((item, index) => draw(component.template, { item, index }))}
    </View>
  );
}

export function UiDivider() {
  const { tokens } = useUiRender();
  return <View style={[styles.divider, { backgroundColor: tokens.border }]} />;
}

const styles = StyleSheet.create({
  rowItem: { flexShrink: 1 },
  rowInput: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 120 },
  panel: { ...shape.option, padding: 12, gap: 12 },
  tabs: { gap: 12 },
  divider: { height: StyleSheet.hairlineWidth * 2, alignSelf: "stretch" },
});
