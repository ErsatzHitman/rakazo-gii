import * as z from "zod";

export const CHAT_CHART_SOURCE_MAX = 8000;
/** Bars (labels times series) a bar chart may draw, so each stays wide enough to see on a phone. */
export const CHAT_CHART_BARS_MAX = 60;

const FIGURE_MAX = 1e15;

/** Text a chart prints, cut with an ellipsis at `max` characters: a long name never voids a chart. */
const clipped = (max: number) =>
  z.string().transform((text) => {
    const letters = [...text];
    return letters.length > max ? `${letters.slice(0, max - 1).join("")}…` : text;
  });

export const ChatChartSchema = z
  .strictObject({
    type: z.enum(["line", "bar"]),
    title: clipped(80).optional(),
    unit: clipped(12).optional(),
    labels: z.array(clipped(40)).min(1).max(60),
    series: z
      .array(
        z.strictObject({
          label: clipped(40),
          values: z.array(z.number().min(-FIGURE_MAX).max(FIGURE_MAX).nullable()).max(60),
        }),
      )
      .min(1)
      .max(4),
  })
  .superRefine((chart, context) => {
    if (chart.series.some((series) => series.values.length !== chart.labels.length)) {
      context.addIssue({ code: "custom", path: ["series"], message: "One value per label" });
    }
    if (chart.type === "bar" && chart.labels.length * chart.series.length > CHAT_CHART_BARS_MAX) {
      context.addIssue({ code: "custom", path: ["series"], message: "Too many bars" });
    }
  });

/** A chart a model writes in a ```chart fence: a line or bar chart of up to four series. */
export type ChatChart = z.infer<typeof ChatChartSchema>;

/** True for a fence whose info string names a chart (```chart, ```Chart title="x"). */
export function isChartFence(info: string | undefined | null): boolean {
  return (info ?? "").trim().split(/\s+/)[0]?.toLowerCase() === "chart";
}

/** The chart a fence's source describes, or undefined when it is not a valid chart spec. */
export function parseChatChart(source: string): ChatChart | undefined {
  if (source.length > CHAT_CHART_SOURCE_MAX) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(source);
  } catch (error) {
    // Not JSON, or nested past what the engine parses: the same "not a chart" answer.
    if (error instanceof SyntaxError || error instanceof RangeError) return undefined;
    throw error;
  }
  const parsed = ChatChartSchema.safeParse(json);
  return parsed.success ? parsed.data : undefined;
}
