import type { UiItemScope } from "@rakazo/chat-ui/ui-surface";
import { ChatMarkdown } from "@rakazo/chat-ui/web";
import type { UiComponent } from "@rakazo/contracts";
import {
  formatUiValue,
  isSafeUiUrl,
  parseChatChart,
  UI_SURFACE_LIMITS,
  uiText,
} from "@rakazo/contracts";
import { Badge, cn } from "@rakazo/ui-web";
import { Progress, ProgressLabel } from "@rakazo/ui-web/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rakazo/ui-web/components/ui/table";
import { useUiText, useUiView } from "./ui-view";

type Scope = UiItemScope | undefined;
type Of<T extends UiComponent["type"]> = Extract<UiComponent, { type: T }>;

/** The components that only show something: no layout, no input, no button. */
export type UiContentComponent = Of<
  "Text" | "Markdown" | "Badge" | "Stat" | "Progress" | "Image" | "KeyValue" | "Table" | "Chart"
>;

const TEXT_STYLES = {
  title: "text-heading3 font-medium text-foreground",
  heading: "text-body-lg font-medium text-foreground",
  body: "text-body text-foreground",
  caption: "text-caption text-muted-foreground",
  muted: "text-body text-muted-foreground",
} as const;
const TONE_TEXT = {
  neutral: "text-foreground",
  success: "text-success",
  warning: "text-warning",
  destructive: "text-destructive",
} as const;
const BADGE_TONES = {
  neutral: { variant: "secondary", className: "" },
  success: { variant: "secondary", className: "bg-success/10 text-success" },
  warning: { variant: "secondary", className: "bg-warning/10 text-warning" },
  destructive: { variant: "destructive", className: "" },
} as const;

export function UiContent({ component, scope }: { component: UiContentComponent; scope: Scope }) {
  switch (component.type) {
    case "Text":
      return <UiText component={component} scope={scope} />;
    case "Markdown":
      return <UiMarkdown component={component} scope={scope} />;
    case "Badge":
      return <UiBadge component={component} scope={scope} />;
    case "Stat":
      return <UiStat component={component} scope={scope} />;
    case "Progress":
      return <UiProgress component={component} scope={scope} />;
    case "Image":
      return <UiImage component={component} scope={scope} />;
    case "KeyValue":
      return <UiKeyValue component={component} scope={scope} />;
    case "Table":
      return <UiTable component={component} scope={scope} />;
    case "Chart":
      return <UiChart component={component} scope={scope} />;
  }
}

function UiText({ component, scope }: { component: Of<"Text">; scope: Scope }) {
  const text = useUiText();
  return (
    <p
      dir="auto"
      className={cn(
        "min-w-0 whitespace-pre-wrap wrap-anywhere",
        TEXT_STYLES[component.style ?? "body"],
      )}
    >
      {text(component.text, scope)}
    </p>
  );
}

function UiMarkdown({ component, scope }: { component: Of<"Markdown">; scope: Scope }) {
  const text = useUiText();
  return (
    <div className="min-w-0 text-body-lg" dir="auto">
      <ChatMarkdown>{text(component.text, scope)}</ChatMarkdown>
    </div>
  );
}

function UiBadge({ component, scope }: { component: Of<"Badge">; scope: Scope }) {
  const text = useUiText();
  const tone = BADGE_TONES[component.tone ?? "neutral"];
  return (
    <Badge variant={tone.variant} className={cn("self-start", tone.className)}>
      {text(component.text, scope)}
    </Badge>
  );
}

function UiStat({ component, scope }: { component: Of<"Stat">; scope: Scope }) {
  const text = useUiText();
  const caption = component.caption === undefined ? "" : text(component.caption, scope);
  return (
    <div className="flex min-w-0 flex-col gap-0.5" dir="auto">
      <span className="text-label text-muted-foreground">{text(component.label, scope)}</span>
      <span
        className={cn(
          "text-heading2 font-medium tabular-nums wrap-anywhere",
          TONE_TEXT[component.tone ?? "neutral"],
        )}
      >
        {text(component.value, scope)}
      </span>
      {caption ? <span className="text-body-sm text-muted-foreground">{caption}</span> : null}
    </div>
  );
}

function UiProgress({ component, scope }: { component: Of<"Progress">; scope: Scope }) {
  const { state, locale } = useUiView();
  const text = useUiText();
  const value = state.evaluate(component.value, scope);
  const max = state.evaluate(component.max, scope);
  const top = typeof max === "number" && max > 0 ? max : 100;
  const done =
    typeof value === "number" && Number.isFinite(value) ? Math.min(Math.max(value, 0), top) : 0;
  const label = component.label === undefined ? "" : text(component.label, scope);
  return (
    <Progress
      value={done}
      max={top}
      className="gap-1.5 [&_[data-slot=progress-track]]:bg-foreground/50 [&_[data-slot=progress-indicator]]:bg-foreground"
    >
      <div className="flex w-full items-baseline justify-between gap-3">
        {label ? <ProgressLabel>{label}</ProgressLabel> : <span />}
        <span className="text-body-sm text-muted-foreground tabular-nums">
          {(done / top).toLocaleString(locale, { style: "percent", maximumFractionDigits: 0 })}
        </span>
      </div>
    </Progress>
  );
}

/** Drawn as a markdown image, so a remote picture waits for a tap like one in a chat reply. */
function UiImage({ component, scope }: { component: Of<"Image">; scope: Scope }) {
  const { state } = useUiView();
  const text = useUiText();
  const url = state.evaluate(component.url, scope);
  if (!isSafeUiUrl(url)) return null;
  const destination = new URL(url).href.replace(
    /[()<>]/g,
    (mark) => `%${mark.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  const alt = text(component.alt, scope).replace(/[[\]\\\r\n]/g, " ");
  return (
    <div className="min-w-0 max-w-full">
      <ChatMarkdown>{`![${alt}](${destination})`}</ChatMarkdown>
    </div>
  );
}

function UiKeyValue({ component, scope }: { component: Of<"KeyValue">; scope: Scope }) {
  const text = useUiText();
  return (
    <dl className="flex min-w-0 flex-col divide-y divide-border">
      {component.rows.map((row, index) => (
        <div key={index} className="flex items-baseline justify-between gap-4 py-1.5 text-body">
          <dt className="text-muted-foreground" dir="auto">
            {text(row.label, scope)}
          </dt>
          <dd className="min-w-0 text-right font-medium wrap-anywhere" dir="auto">
            {text(row.value, scope)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function UiTable({ component, scope }: { component: Of<"Table">; scope: Scope }) {
  const { state, locale } = useUiView();
  const raw = state.evaluate(component.rows, scope);
  const rows = Array.isArray(raw) ? raw.slice(0, UI_SURFACE_LIMITS.itemsShown) : [];
  const cell = (row: unknown, column: Of<"Table">["columns"][number]) => {
    const value =
      typeof row === "object" && row !== null && Object.hasOwn(row, column.key)
        ? (row as Record<string, unknown>)[column.key]
        : undefined;
    return column.format ? formatUiValue(value, column.format, locale) : uiText(value, locale);
  };
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {component.columns.map((column) => (
            <TableHead key={column.key} className={cn(column.align === "end" && "text-right")}>
              {column.label}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row, index) => (
          <TableRow key={index}>
            {component.columns.map((column) => (
              <TableCell
                key={column.key}
                className={cn("wrap-anywhere", column.align === "end" && "text-right tabular-nums")}
              >
                {cell(row, column)}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** Drawn by the chat's own chart view: the surface's chart goes through a chart fence. */
function UiChart({ component, scope }: { component: Of<"Chart">; scope: Scope }) {
  const { state, locale } = useUiView();
  const text = useUiText();
  const evaluate = (value: unknown) => state.evaluate(value, scope);
  const labels = evaluate(component.labels);
  const parsed = parseChatChart(
    JSON.stringify({
      type: component.chart,
      ...(component.title === undefined ? {} : { title: text(component.title, scope) }),
      ...(component.unit === undefined ? {} : { unit: text(component.unit, scope) }),
      labels: Array.isArray(labels) ? labels.map((label) => uiText(label, locale)) : [],
      series: component.series.map((series) => ({
        label: text(series.label, scope),
        values: evaluate(series.values),
      })),
    }),
  );
  if (!parsed) return null;
  const source = JSON.stringify(parsed);
  // A fence longer than any backtick run in the data, so a label cannot close it early.
  const ticks = "`".repeat(
    Math.max(3, ...[...source.matchAll(/`+/g)].map((run) => run[0].length + 1)),
  );
  return (
    <div className="min-w-0 max-w-full">
      <ChatMarkdown>{`${ticks}chart\n${source}\n${ticks}`}</ChatMarkdown>
    </div>
  );
}
