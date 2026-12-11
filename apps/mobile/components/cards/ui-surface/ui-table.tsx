import type { UiItemScope } from "@rakazo/chat-ui/ui-surface";
import { formatUiValue, UI_SURFACE_LIMITS, uiText } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { useState } from "react";
import type { LayoutChangeEvent } from "react-native";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import type { UiOf } from "./ui-render-context";
import { useUiRender, useUiText } from "./ui-render-context";

const COLUMN_MIN_WIDTH = 104;

function cellValue(row: unknown, key: string): unknown {
  return typeof row === "object" && row !== null && !Array.isArray(row)
    ? (row as Record<string, unknown>)[key]
    : undefined;
}

/**
 * A grid of columns. Columns share the card's width when they fit; otherwise each keeps a
 * readable width and the grid scrolls sideways.
 */
export function UiTable({ component, scope }: { component: UiOf<"Table">; scope?: UiItemScope }) {
  const { state, tokens, locale } = useUiRender();
  const text = useUiText(scope);
  const [width, setWidth] = useState(0);
  const evaluated = state.evaluate(component.rows, scope);
  const rows = Array.isArray(evaluated) ? evaluated.slice(0, UI_SURFACE_LIMITS.itemsShown) : [];
  const columnWidth = Math.max(COLUMN_MIN_WIDTH, Math.floor(width / component.columns.length));
  return (
    <View
      onLayout={(event: LayoutChangeEvent) => setWidth(Math.floor(event.nativeEvent.layout.width))}
    >
      <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false}>
        <View>
          <View style={[styles.row, { borderBottomColor: tokens.border }]}>
            {component.columns.map((column) => (
              <Text
                key={column.key}
                style={[
                  typeScale.label,
                  styles.cell,
                  {
                    width: columnWidth,
                    color: tokens.mutedForeground,
                    textAlign: column.align === "end" ? "right" : "left",
                  },
                ]}
              >
                {text(column.label)}
              </Text>
            ))}
          </View>
          {rows.map((row, index) => (
            <View
              key={index}
              style={[
                styles.row,
                index < rows.length - 1 && { borderBottomColor: tokens.border },
                index === rows.length - 1 && styles.lastRow,
              ]}
            >
              {component.columns.map((column) => {
                const value = cellValue(row, column.key);
                return (
                  <Text
                    key={column.key}
                    style={[
                      typeScale.secondary,
                      styles.cell,
                      {
                        width: columnWidth,
                        color: tokens.foreground,
                        textAlign: column.align === "end" ? "right" : "left",
                      },
                    ]}
                  >
                    {column.format
                      ? formatUiValue(value, column.format, locale)
                      : uiText(value, locale)}
                  </Text>
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth },
  lastRow: { borderBottomWidth: 0 },
  cell: { paddingVertical: 8, paddingHorizontal: 6 },
});
