import { ChatChartContext } from "@rakazo/chat-ui/native";
import type { UiItemScope } from "@rakazo/chat-ui/ui-surface";
import { ChatChartSchema } from "@rakazo/contracts";
import { useContext, useMemo } from "react";
import type { UiOf } from "./ui-render-context";
import { useUiRender, useUiText } from "./ui-render-context";

const figure = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/**
 * A line or bar chart, drawn by the app's chart view. A chart whose data does not fit the chart
 * spec (wrong lengths, too many bars) is left out rather than drawn wrong.
 */
export function UiChart({ component, scope }: { component: UiOf<"Chart">; scope?: UiItemScope }) {
  const { state, tokens } = useUiRender();
  const text = useUiText(scope);
  const Chart = useContext(ChatChartContext);
  const labels = state.evaluate(component.labels, scope);
  const candidate = {
    type: component.chart,
    title: text(component.title) || undefined,
    unit: text(component.unit) || undefined,
    labels: Array.isArray(labels) ? labels.map((label) => text(label)) : [],
    series: component.series.map((series) => {
      const values = state.evaluate(series.values, scope);
      return { label: text(series.label), values: Array.isArray(values) ? values.map(figure) : [] };
    }),
  };
  // The key keeps the parsed chart steady while nothing it shows has changed.
  const key = JSON.stringify(candidate);
  const parsed = useMemo(() => ChatChartSchema.safeParse(JSON.parse(key)), [key]);
  if (!Chart || !parsed.success) return null;
  return <Chart chart={parsed.data} palette={tokens} />;
}
