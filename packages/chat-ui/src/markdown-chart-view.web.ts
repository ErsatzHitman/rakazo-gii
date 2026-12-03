import { bestEffort } from "@rakazo/logging/best-effort";
import { useEffect, useState } from "react";
import type { ChartView as ChartViewComponent } from "./markdown-chart.web";

type ChartView = typeof ChartViewComponent;

let loaded: ChartView | undefined;
let loading: Promise<ChartView | undefined> | undefined;

// The chart's drawing code loads the first time a reply holds a chart, not with the chat.
function loadChartView() {
  loading ??= bestEffort("load chat chart", import("./markdown-chart.web")).then((module) => {
    if (module) loaded = module.ChartView;
    else loading = undefined;
    return loaded;
  });
  return loading;
}

/** The chart component once its code has loaded; until then, or if it fails to load, undefined. */
export function useChartView(): ChartView | undefined {
  const [view, setView] = useState(() => loaded);
  useEffect(() => {
    if (view) return;
    let current = true;
    void loadChartView().then((next) => {
      // A component is a function, so state takes it through an updater.
      if (current && next) setView(() => next);
    });
    return () => {
      current = false;
    };
  }, [view]);
  return view;
}
