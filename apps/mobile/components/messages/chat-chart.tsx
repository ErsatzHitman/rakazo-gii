import { useLingui } from "@lingui/react/macro";
import { CHART_AREA_OPACITY, chartLayout, indexAt, pointReadout } from "@rakazo/chat-ui/chart";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { ChatChartProps } from "@rakazo/chat-ui/native";
import { MAX_FONT_SCALE, typeScale } from "@rakazo/ui-tokens";
import { useMemo, useState } from "react";
import type { GestureResponderEvent, LayoutChangeEvent } from "react-native";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from "react-native-svg";
import { shape } from "../../lib/appearance/shape";

const FALLBACK_WIDTH = 320;
const TIP_WIDTH = 150;
const TIP_GAP = 8;
const TIP_PADDING = 8;
const TIP_LINE = typeScale.caption.lineHeight;
const TIP_HIDE_MS = 5000;

type Active = { index: number; touch: boolean };

/**
 * A line or bar chart drawn with SVG. Touching or dragging picks the nearest point and a card
 * shows the exact figures there; it leaves after a few seconds or when the chart is touched
 * outside its plot. VoiceOver and TalkBack step through the points as an adjustable control, and
 * a point chosen that way stays until the next action.
 */
export function ChatChartView({ chart, palette }: ChatChartProps) {
  const { t } = useLingui();
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  const layout = useMemo(() => chartLayout(chart, width), [chart, width]);
  const [active, setActive] = useState<Active | null>(null);
  const [measuredHeight, setMeasuredHeight] = useState(0);
  useTimeout(() => setActive(null), active?.touch ? TIP_HIDE_MS : null, active);

  const point = active ? layout.points[active.index] : undefined;
  const count = layout.points.length;
  const tipHeight =
    measuredHeight || (point ? 2 * TIP_PADDING + TIP_LINE * (1 + point.rows.length) : 0);
  const name = chart.title || t`Chart`;
  const pick = (event: GestureResponderEvent) => {
    const index = indexAt(layout, event.nativeEvent.locationX);
    setActive(index === null ? null : { index, touch: true });
  };
  const step = (by: 1 | -1) =>
    setActive((current) => ({
      index: Math.min(count - 1, Math.max(0, (current?.index ?? (by > 0 ? -1 : count)) + by)),
      touch: false,
    }));

  return (
    <View
      style={[styles.card, { backgroundColor: palette.background, borderColor: palette.border }]}
    >
      {chart.title ? (
        <Text
          maxFontSizeMultiplier={MAX_FONT_SCALE}
          style={[styles.title, { color: palette.foreground }]}
        >
          {chart.title}
        </Text>
      ) : null}
      {layout.legend.length > 1 ? (
        <View style={styles.key}>
          {layout.legend.map((item, index) => (
            <View key={index} style={styles.keyItem}>
              <View style={[styles.swatch, { backgroundColor: item.color }]} />
              <Text
                maxFontSizeMultiplier={MAX_FONT_SCALE}
                style={[styles.keyText, { color: palette.mutedForeground }]}
              >
                {item.name}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      <View
        onLayout={(event: LayoutChangeEvent) => {
          const next = Math.round(event.nativeEvent.layout.width);
          if (next > 0) setWidth(next);
        }}
        onTouchStart={pick}
        onTouchMove={pick}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={`${name}. ${layout.summary}`}
        accessibilityValue={{ text: point ? pointReadout(point) : "" }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(event) =>
          step(event.nativeEvent.actionName === "increment" ? 1 : -1)
        }
        onAccessibilityEscape={() => setActive(null)}
      >
        <Svg width={layout.width} height={layout.height} pointerEvents="none">
          {layout.ticks.map((tick, index) => (
            <G key={index}>
              <Line
                x1={layout.left}
                x2={layout.right}
                y1={tick.y}
                y2={tick.y}
                stroke={palette.border}
                strokeWidth={StyleSheet.hairlineWidth}
              />
              <SvgText
                x={layout.left - 8}
                y={tick.y + 4}
                fill={palette.mutedForeground}
                fontSize={11}
                textAnchor="end"
              >
                {tick.text}
              </SvgText>
            </G>
          ))}
          {layout.labels.map((label, index) => (
            <SvgText
              key={index}
              x={label.x}
              y={layout.height - 4}
              fill={palette.mutedForeground}
              fontSize={11}
              textAnchor={label.anchor}
            >
              {label.text}
            </SvgText>
          ))}
          {layout.area ? (
            <Path d={layout.area} fill={layout.lines[0]?.color} fillOpacity={CHART_AREA_OPACITY} />
          ) : null}
          {layout.lines.map((line, index) => (
            <G key={index}>
              <Path
                d={line.path}
                fill="none"
                stroke={line.color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {line.dots.map((dot, at) => (
                <Circle key={at} cx={dot.x} cy={dot.y} r={3.5} fill={line.color} />
              ))}
            </G>
          ))}
          {layout.bars.map((bar, index) => (
            <Rect
              key={index}
              x={bar.x}
              y={bar.y}
              width={bar.width}
              height={bar.height}
              fill={bar.color}
            />
          ))}
          {point ? (
            <G>
              <Line
                x1={point.x}
                x2={point.x}
                y1={layout.top}
                y2={layout.baseline}
                stroke={palette.mutedForeground}
                strokeWidth={StyleSheet.hairlineWidth}
              />
              {chart.type === "line"
                ? point.rows.map((row, index) =>
                    row.y === null ? null : (
                      <Circle
                        key={index}
                        cx={point.x}
                        cy={row.y}
                        r={4}
                        fill={row.color}
                        stroke={palette.background}
                        strokeWidth={2}
                      />
                    ),
                  )
                : null}
            </G>
          ) : null}
        </Svg>
        {point ? (
          <View
            pointerEvents="none"
            onLayout={(event: LayoutChangeEvent) =>
              setMeasuredHeight(Math.round(event.nativeEvent.layout.height))
            }
            style={[
              styles.tip,
              {
                backgroundColor: palette.popover,
                borderColor: palette.border,
                left: Math.min(Math.max(point.x - TIP_WIDTH / 2, 0), layout.width - TIP_WIDTH),
                top: tipTop(point.top, tipHeight, layout.height),
              },
            ]}
          >
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              maxFontSizeMultiplier={MAX_FONT_SCALE}
              style={[styles.tipText, { color: palette.mutedForeground }]}
            >
              {point.title}
            </Text>
            {point.rows.map((row, index) => (
              <View key={index} style={styles.tipRow}>
                <View style={[styles.swatch, { backgroundColor: row.color }]} />
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={MAX_FONT_SCALE}
                  style={[styles.tipText, styles.tipName, { color: palette.popoverForeground }]}
                >
                  {row.name}
                </Text>
                <Text
                  maxFontSizeMultiplier={MAX_FONT_SCALE}
                  style={[styles.tipText, { color: palette.popoverForeground }]}
                >
                  {row.text}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** Above the point, or below it when the top of the card would cut the tip off. */
function tipTop(pointTop: number, tipHeight: number, plotHeight: number) {
  const above = pointTop - TIP_GAP - tipHeight;
  const top = above >= 0 ? above : pointTop + TIP_GAP;
  return Math.max(0, Math.min(top, plotHeight - tipHeight));
}

const styles = StyleSheet.create({
  card: {
    width: "100%",
    borderWidth: StyleSheet.hairlineWidth,
    ...shape.card,
    padding: 12,
    overflow: "hidden",
  },
  title: { ...typeScale.cardTitle, marginBottom: 4 },
  key: { flexDirection: "row", flexWrap: "wrap", columnGap: 12, rowGap: 2, marginBottom: 4 },
  keyItem: { flexDirection: "row", alignItems: "center", columnGap: 6 },
  keyText: typeScale.caption,
  swatch: { width: 8, height: 8, borderRadius: 4 },
  tip: {
    position: "absolute",
    width: TIP_WIDTH,
    padding: TIP_PADDING,
    borderWidth: StyleSheet.hairlineWidth,
    ...shape.option,
  },
  tipRow: { flexDirection: "row", alignItems: "center", columnGap: 6 },
  tipName: { flex: 1 },
  tipText: typeScale.caption,
});
