import type { ChatChart } from "@rakazo/contracts";
import { isChartFence, parseChatChart } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { useCallback } from "react";
import { useChartView } from "./markdown-chart-view.web";
import { useMarkdownCopy } from "./markdown-copy";
import { CopyButton } from "./markdown-copy-button.web";

/** The chart a ```chart fence describes and its source, or undefined for any other block or an invalid spec. */
export function chartFence(language: string, code: string) {
  if (!isChartFence(language)) return undefined;
  const source = code.trimEnd();
  const chart = parseChatChart(source);
  return chart && { chart, source };
}

/** The drawn chart with its Copy button, or the code block until the chart's code has loaded. */
export function ChartBlock({
  chart,
  source,
  fallback,
}: {
  chart: ChatChart;
  source: string;
  fallback: ReactNode;
}) {
  const copy = useMarkdownCopy();
  const View = useChartView();
  const readSource = useCallback(() => source, [source]);
  if (!View) return fallback;
  return (
    <div className="rk-chat-markdown-pre-wrap">
      <View chart={chart} />
      <CopyButton read={readSource} label={copy.copyCode} />
    </div>
  );
}
