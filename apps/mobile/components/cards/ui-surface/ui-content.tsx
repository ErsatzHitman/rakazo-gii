import { ChatMarkdown } from "@rakazo/chat-ui/native";
import type { UiItemScope } from "@rakazo/chat-ui/ui-surface";
import { isSafeUiUrl } from "@rakazo/contracts";
import type { ColorTokens } from "@rakazo/ui-tokens";
import { typeScale } from "@rakazo/ui-tokens";
import { StyleSheet, Text, View } from "react-native";
import { withAlpha } from "../../../lib/appearance/ripple";
import { shape } from "../../../lib/appearance/shape";
import type { UiOf } from "./ui-render-context";
import { useUiRender, useUiText } from "./ui-render-context";

type Tone = "neutral" | "success" | "warning" | "destructive" | undefined;

function toneColor(tokens: ColorTokens, tone: Tone): string {
  switch (tone) {
    case "success":
      return tokens.success;
    case "warning":
      return tokens.warning;
    case "destructive":
      return tokens.destructive;
    default:
      return tokens.foreground;
  }
}

const TEXT_STYLES = {
  title: typeScale.headline,
  heading: typeScale.cardTitle,
  body: typeScale.body,
  caption: typeScale.caption,
  muted: typeScale.secondary,
} as const;

export function UiText({ component, scope }: { component: UiOf<"Text">; scope?: UiItemScope }) {
  const { tokens } = useUiRender();
  const text = useUiText(scope);
  const style = component.style ?? "body";
  const quiet = style === "caption" || style === "muted";
  return (
    <Text
      accessibilityRole={style === "title" || style === "heading" ? "header" : undefined}
      style={[TEXT_STYLES[style], { color: quiet ? tokens.mutedForeground : tokens.foreground }]}
    >
      {text(component.text)}
    </Text>
  );
}

export function UiMarkdown({
  component,
  scope,
}: {
  component: UiOf<"Markdown">;
  scope?: UiItemScope;
}) {
  const { tokens, scheme } = useUiRender();
  const text = useUiText(scope);
  return (
    <ChatMarkdown palette={tokens} colorScheme={scheme}>
      {text(component.text)}
    </ChatMarkdown>
  );
}

export function UiBadge({ component, scope }: { component: UiOf<"Badge">; scope?: UiItemScope }) {
  const { tokens } = useUiRender();
  const text = useUiText(scope);
  const toned = component.tone !== undefined && component.tone !== "neutral";
  const color = toned ? toneColor(tokens, component.tone) : tokens.secondaryForeground;
  return (
    <View
      style={[styles.badge, { backgroundColor: toned ? withAlpha(color, 0.16) : tokens.secondary }]}
    >
      <Text style={[typeScale.label, { color }]}>{text(component.text)}</Text>
    </View>
  );
}

export function UiStat({ component, scope }: { component: UiOf<"Stat">; scope?: UiItemScope }) {
  const { tokens } = useUiRender();
  const text = useUiText(scope);
  const caption = text(component.caption);
  return (
    <View style={styles.stat}>
      <Text style={[typeScale.caption, { color: tokens.mutedForeground }]}>
        {text(component.label)}
      </Text>
      <Text style={[typeScale.headline, { color: toneColor(tokens, component.tone) }]}>
        {text(component.value)}
      </Text>
      {caption ? (
        <Text style={[typeScale.caption, { color: tokens.mutedForeground }]}>{caption}</Text>
      ) : null}
    </View>
  );
}

function figure(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function UiProgress({
  component,
  scope,
}: {
  component: UiOf<"Progress">;
  scope?: UiItemScope;
}) {
  const { state, tokens } = useUiRender();
  const text = useUiText(scope);
  const max = figure(state.evaluate(component.max, scope)) ?? 100;
  const value = figure(state.evaluate(component.value, scope)) ?? 0;
  const fraction = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const label = text(component.label);
  return (
    <View style={styles.progress}>
      {label ? (
        <Text style={[typeScale.caption, { color: tokens.mutedForeground }]}>{label}</Text>
      ) : null}
      <View
        accessibilityRole="progressbar"
        accessibilityLabel={label || undefined}
        accessibilityValue={{ min: 0, max: 100, now: Math.round(fraction * 100) }}
        style={[styles.track, { backgroundColor: tokens.muted }]}
      >
        <View
          style={[styles.fill, { width: `${fraction * 100}%`, backgroundColor: tokens.foreground }]}
        />
      </View>
    </View>
  );
}

/**
 * An https image, drawn by the chat's markdown image, so it waits for a tap when remote images
 * are off, exactly as an image in a reply does.
 */
export function UiImage({ component, scope }: { component: UiOf<"Image">; scope?: UiItemScope }) {
  const { state, tokens, scheme } = useUiRender();
  const text = useUiText(scope);
  const url = state.evaluate(component.url, scope);
  if (!isSafeUiUrl(url)) return null;
  const alt = text(component.alt).replace(/[[\]\\]/g, " ");
  const href = new URL(url).href.replace(/\(/g, "%28").replace(/\)/g, "%29");
  return (
    <ChatMarkdown palette={tokens} colorScheme={scheme}>
      {`![${alt}](${href})`}
    </ChatMarkdown>
  );
}

export function UiKeyValue({
  component,
  scope,
}: {
  component: UiOf<"KeyValue">;
  scope?: UiItemScope;
}) {
  const { tokens } = useUiRender();
  const text = useUiText(scope);
  return (
    <View style={styles.rows}>
      {component.rows.map((row, index) => (
        <View key={index} style={styles.keyValue}>
          <Text style={[typeScale.secondary, styles.key, { color: tokens.mutedForeground }]}>
            {text(row.label)}
          </Text>
          <Text style={[typeScale.secondary, styles.value, { color: tokens.foreground }]}>
            {text(row.value)}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    ...shape.pill,
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  stat: { gap: 2 },
  progress: { gap: 6 },
  track: { height: 8, borderRadius: 4, overflow: "hidden" },
  fill: { height: 8, borderRadius: 4 },
  rows: { gap: 8 },
  keyValue: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  key: { flexShrink: 1, flexBasis: "40%" },
  value: { flex: 1, textAlign: "right" },
});
