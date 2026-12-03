import type { ChatChart } from "@rakazo/contracts";
import {
  axisGutter,
  finite,
  isolated,
  lineLabels,
  linePath,
  numberFormatOptions,
  textWidth,
  thinLabels,
  unitText,
  valueScale,
} from "@rakazo/contracts";
import { pageKitPalette } from "@rakazo/ui-tokens";

// Three named hues, then one grey. The page palette holds the same series colors in both themes,
// so a chart needs no appearance; only its text and lines follow the theme.
const SERIES_COLORS = [
  pageKitPalette.dark.c1,
  pageKitPalette.dark.c2,
  pageKitPalette.dark.c3,
  pageKitPalette.dark.other,
] as const;

export const chartSeriesColor = (index: number): string =>
  SERIES_COLORS[Math.min(index, SERIES_COLORS.length - 1)]!;

export const CHART_AREA_OPACITY = 0.16;

const PLOT = { top: 10, bottom: 22, right: 4 };
const AXIS_LABEL_MAX = 12;
const MIN_WIDTH = 160;

const formatters = new Map<Intl.NumberFormatOptions, Intl.NumberFormat>();

// The device's own language and separators; an engine without compact or scientific notation
// writes the figure in full instead.
function numberFormat(options: Intl.NumberFormatOptions): Intl.NumberFormat {
  let known = formatters.get(options);
  if (!known) {
    try {
      known = new Intl.NumberFormat(undefined, options);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      known = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
    }
    formatters.set(options, known);
  }
  return known;
}

function formatFigure(value: number, unit: string | undefined): string {
  const text = numberFormat(numberFormatOptions(value)).format(value);
  return unit ? unitText(text, unit) : text;
}

/** An axis label cut to a few characters; the tooltip keeps the full text. */
function axisLabel(text: string): string {
  const letters = [...text];
  return letters.length > AXIS_LABEL_MAX
    ? `${letters.slice(0, AXIS_LABEL_MAX - 1).join("")}…`
    : text;
}

export type ChartRow = { name: string; text: string; color: string; y: number | null };
export type ChartPoint = { x: number; top: number; title: string; rows: ChartRow[] };
export type ChartLayout = {
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  baseline: number;
  ticks: { y: number; text: string }[];
  labels: { x: number; text: string; anchor: "start" | "middle" | "end" }[];
  lines: { color: string; path: string; dots: { x: number; y: number }[] }[];
  /** Fill under the line of a single, unbroken series. */
  area: string;
  bars: { x: number; y: number; width: number; height: number; color: string }[];
  points: ChartPoint[];
  legend: { name: string; color: string }[];
  /** Data only, with no words of its own: series, first and last figures. */
  summary: string;
};

/** Where every mark of a chart sits at `width` pixels wide, and the figures a tooltip shows. */
export function chartLayout(chart: ChatChart, width: number): ChartLayout {
  const drawn = Math.max(MIN_WIDTH, Math.round(width));
  const count = chart.labels.length;
  const format = (value: number) => formatFigure(value, chart.unit);
  const all = chart.series.flatMap((series) => series.values.filter(finite));
  const scale = valueScale(all.length ? all : [0]);
  const tickText = scale.ticks.map(format);
  const left = axisGutter(tickText);
  const right = drawn - PLOT.right;
  const height = drawn >= 480 ? 240 : 200;
  const baseline = height - PLOT.bottom;
  const y = (value: number) =>
    baseline -
    ((Math.min(scale.high, Math.max(scale.low, value)) - scale.low) / (scale.high - scale.low)) *
      (baseline - PLOT.top);
  const isBar = chart.type === "bar";
  const slot = (right - left) / count;
  const x = (index: number) =>
    isBar
      ? left + (index + 0.5) * slot
      : left + (count > 1 ? (index / (count - 1)) * (right - left) : (right - left) / 2);

  const short = chart.labels.map(axisLabel);
  let labels: ChartLayout["labels"];
  if (isBar) {
    const labelWidth = Math.max(...short.map((label) => textWidth(label) + 6), slot);
    labels = thinLabels(count, right - left, labelWidth, 40).map((index) => {
      const half = textWidth(short[index]!) / 2;
      const at = x(index);
      return {
        x: at,
        text: short[index]!,
        anchor: at + half > drawn ? "end" : at - half < 0 ? "start" : "middle",
      };
    });
  } else {
    labels = lineLabels(short, x).map((index) => ({
      x: x(index),
      text: short[index]!,
      anchor: count < 2 ? "middle" : index === 0 ? "start" : index === count - 1 ? "end" : "middle",
    }));
  }

  const zero = y(Math.max(scale.low, Math.min(scale.high, 0)));
  const groupWidth = slot * 0.7;
  const barSlot = groupWidth / chart.series.length;
  const bars: ChartLayout["bars"] = [];
  if (isBar) {
    chart.series.forEach((series, seriesIndex) => {
      series.values.forEach((value, index) => {
        if (!finite(value)) return;
        const top = y(value);
        bars.push({
          x: left + index * slot + (slot - groupWidth) / 2 + seriesIndex * barSlot,
          y: Math.min(top, zero),
          width: Math.max(1, barSlot - 1),
          height: Math.abs(top - zero),
          color: chartSeriesColor(seriesIndex),
        });
      });
    });
  }

  const lines: ChartLayout["lines"] = isBar
    ? []
    : chart.series.map((series, index) => ({
        color: chartSeriesColor(index),
        path: linePath(series.values, x, y),
        dots: series.values.flatMap((value, at) =>
          finite(value) && isolated(series.values, at) ? [{ x: x(at), y: y(value) }] : [],
        ),
      }));

  const only = chart.series.length === 1 ? chart.series[0]!.values : undefined;
  const first = only ? only.findIndex(finite) : -1;
  const last = only ? only.length - 1 - [...only].reverse().findIndex(finite) : -1;
  const area =
    !isBar && only && first >= 0 && only.every((v, i) => i < first || i > last || finite(v))
      ? `${linePath(only, x, y)}L${x(last).toFixed(1)} ${zero.toFixed(1)}L${x(first).toFixed(1)} ${zero.toFixed(1)}Z`
      : "";

  const points = chart.labels.map((title, index): ChartPoint => {
    const tops = chart.series.flatMap((series) => {
      const value = series.values[index];
      return finite(value) ? [y(value)] : [];
    });
    return {
      x: x(index),
      top: Math.min(baseline, ...tops),
      title,
      rows: chart.series.map((series, seriesIndex) => {
        const value = series.values[index];
        return {
          name: series.label,
          text: finite(value) ? format(value) : "–",
          color: chartSeriesColor(seriesIndex),
          y: finite(value) ? y(value) : null,
        };
      }),
    };
  });

  const summary = chart.series
    .map((series) => {
      const at = series.values.findIndex(finite);
      if (at < 0) return series.label;
      const end = series.values.length - 1 - [...series.values].reverse().findIndex(finite);
      const figure = (index: number) => `${chart.labels[index]} ${format(series.values[index]!)}`;
      return `${series.label}: ${at === end ? figure(at) : `${figure(at)} – ${figure(end)}`}`;
    })
    .join("; ");

  return {
    width: drawn,
    height,
    left,
    right,
    top: PLOT.top,
    baseline,
    ticks: scale.ticks.map((value, index) => ({ y: y(value), text: tickText[index]! })),
    labels,
    lines,
    area,
    bars,
    points,
    legend: chart.series.map((series, index) => ({
      name: series.label,
      color: chartSeriesColor(index),
    })),
    summary,
  };
}

/** What a screen reader says for a point: its title, then each series and its figure. */
export const pointReadout = (point: ChartPoint): string =>
  `${point.title}: ${point.rows.map((row) => `${row.name} ${row.text}`).join(", ")}`;

/** The point nearest `px` across the plot, or null when it is outside the plot. */
export function indexAt(layout: ChartLayout, px: number): number | null {
  if (layout.points.length === 0 || px < layout.left - 12 || px > layout.right + 4) return null;
  let nearest = 0;
  layout.points.forEach((point, index) => {
    if (Math.abs(point.x - px) < Math.abs(layout.points[nearest]!.x - px)) nearest = index;
  });
  return nearest;
}
