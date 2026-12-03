import type { ChatChart } from "@rakazo/contracts";
import type { KeyboardEvent, PointerEvent } from "react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CHART_AREA_OPACITY, chartLayout, indexAt, pointReadout } from "./chart";
import { useMarkdownCopy } from "./markdown-copy";

const FALLBACK_WIDTH = 560;
const TIP_GAP = 18;
const TIP_FALLBACK_WIDTH = 128;

/** The chart's width, measured so tick text keeps its size on a phone. */
function useWidth() {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  useEffect(() => {
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return { setElement, width };
}

/**
 * A line or bar chart drawn as SVG. Hover, a touch or the arrow keys pick a point, and a card
 * shows the exact figures there. Text and lines take the app's colors from CSS, so a theme change
 * needs no redraw.
 */
export function ChartView({ chart }: { chart: ChatChart }) {
  const copy = useMarkdownCopy();
  const { setElement, width } = useWidth();
  const layout = useMemo(() => chartLayout(chart, width), [chart, width]);
  const [active, setActive] = useState<{ index: number; keyboard: boolean } | null>(null);
  const count = layout.points.length;
  const point = active ? layout.points[active.index] : undefined;
  const tip = useRef<HTMLDivElement>(null);
  const [tipSize, setTipSize] = useState({ width: TIP_FALLBACK_WIDTH, height: 0 });
  // The card is centered on the point, so it needs half its own width on either side, and it
  // goes below the point when there is no room above; it is measured before paint so it never
  // leaves the plot.
  useLayoutEffect(() => {
    if (point && tip.current) {
      setTipSize({ width: tip.current.offsetWidth, height: tip.current.offsetHeight });
    }
  }, [point]);
  const tipEdge = Math.min(tipSize.width, layout.width) / 2;
  const tipBelow = point ? point.top - TIP_GAP - tipSize.height < 0 : false;

  const pick = (event: PointerEvent<SVGSVGElement>) => {
    const index = indexAt(layout, event.clientX - event.currentTarget.getBoundingClientRect().left);
    setActive(index === null ? null : { index, keyboard: false });
  };
  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const at = active?.index;
    const next: Record<string, number> = {
      ArrowRight: (at ?? -1) + 1,
      ArrowLeft: (at ?? count) - 1,
      Home: 0,
      End: count - 1,
    };
    if (event.key === "Escape") {
      setActive(null);
      return;
    }
    const target = next[event.key];
    if (target === undefined) return;
    event.preventDefault();
    setActive({ index: Math.min(count - 1, Math.max(0, target)), keyboard: true });
  };

  return (
    <figure className="rk-chat-markdown-chart" data-testid="chat-chart">
      {chart.title ? <figcaption className="rk-chat-chart-title">{chart.title}</figcaption> : null}
      {layout.legend.length > 1 ? (
        <ul className="rk-chat-chart-key">
          {layout.legend.map((item, index) => (
            <li className="rk-chat-chart-key-item" key={index}>
              <span className="rk-chat-chart-swatch" style={{ background: item.color }} />
              {item.name}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="rk-chat-chart-plot" ref={setElement}>
        <svg
          className="rk-chat-chart-svg"
          role="img"
          aria-label={`${chart.title || copy.chart}. ${layout.summary}`}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys step through the points once the chart has focus
          tabIndex={0}
          width={layout.width}
          height={layout.height}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={(event) => {
            // A touch pointer leaves when the finger lifts, so the figures stay until the next tap.
            if (event.pointerType !== "touch") setActive(null);
          }}
          onPointerCancel={() => setActive(null)}
          onKeyDown={onKeyDown}
          onBlur={() => setActive(null)}
        >
          {layout.ticks.map((tick, index) => (
            <g key={index}>
              <line
                className="rk-chat-chart-grid"
                x1={layout.left}
                x2={layout.right}
                y1={tick.y}
                y2={tick.y}
              />
              <text
                className="rk-chat-chart-tick"
                x={layout.left - 8}
                y={tick.y}
                dy="0.35em"
                textAnchor="end"
              >
                {tick.text}
              </text>
            </g>
          ))}
          {layout.labels.map((label, index) => (
            <text
              key={index}
              className="rk-chat-chart-tick"
              x={label.x}
              y={layout.height - 4}
              textAnchor={label.anchor}
            >
              {label.text}
            </text>
          ))}
          {layout.area ? (
            <path
              d={layout.area}
              fill={layout.lines[0]?.color}
              fillOpacity={CHART_AREA_OPACITY}
              stroke="none"
            />
          ) : null}
          {layout.lines.map((line, index) => (
            <g key={index}>
              <path
                d={line.path}
                fill="none"
                stroke={line.color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {line.dots.map((dot, at) => (
                <circle key={at} cx={dot.x} cy={dot.y} r={3.5} fill={line.color} />
              ))}
            </g>
          ))}
          {layout.bars.map((bar, index) => (
            <rect
              key={index}
              x={bar.x}
              y={bar.y}
              width={bar.width}
              height={bar.height}
              fill={bar.color}
            />
          ))}
          {point ? (
            <g>
              <line
                className="rk-chat-chart-crosshair"
                x1={point.x}
                x2={point.x}
                y1={layout.top}
                y2={layout.baseline}
              />
              {chart.type === "line"
                ? point.rows.map((row, index) =>
                    row.y === null ? null : (
                      <circle
                        key={index}
                        className="rk-chat-chart-dot"
                        cx={point.x}
                        cy={row.y}
                        r={4}
                        fill={row.color}
                      />
                    ),
                  )
                : null}
            </g>
          ) : null}
        </svg>
        {point ? (
          <div
            ref={tip}
            className="rk-chat-chart-tip"
            data-below={tipBelow ? "" : undefined}
            style={{
              left: Math.min(Math.max(point.x, tipEdge), layout.width - tipEdge),
              top: tipBelow ? point.top + TIP_GAP : point.top - TIP_GAP,
            }}
          >
            <div className="rk-chat-chart-tip-title">{point.title}</div>
            {point.rows.map((row, index) => (
              <div className="rk-chat-chart-tip-row" key={index}>
                <span className="rk-chat-chart-swatch" style={{ background: row.color }} />
                <span className="rk-chat-chart-tip-name">{row.name}</span>
                <b>{row.text}</b>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <div className="rk-chat-chart-status" role="status">
        {active?.keyboard && point ? pointReadout(point) : ""}
      </div>
    </figure>
  );
}
