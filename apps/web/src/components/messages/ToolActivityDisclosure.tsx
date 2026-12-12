import { Plural, Trans } from "@lingui/react/macro";
import { LIVE_TOOL_STEP_WINDOW, toolActivity, toolStepStatus } from "@rakazo/chat-ui/tool-activity";
import { ChatMarkdown } from "@rakazo/chat-ui/web";
import type { ThreadMessage } from "@rakazo/contracts";
import type { ToolStep } from "@rakazo/core";
import { formatCompactDuration } from "@rakazo/core";
import { Button, cn } from "@rakazo/ui-web";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@rakazo/ui-web/components/ui/collapsible";
import { Activity, ChevronRight } from "@rakazo/ui-web/icons";
import { useState } from "react";
import { ActivityGlyph, activityTone, ToolGlyph } from "../ai/Activity";

function StepResult({ step, current }: { step: ToolStep; current: boolean }) {
  const status = toolStepStatus(step, current);
  const { failed, stopped, succeeded } = step.outcomes ?? {};
  if (status === "unknown" && !succeeded) return null;
  return (
    <span
      data-status={status}
      className={cn(
        "ms-auto inline-flex flex-wrap items-center gap-x-1 text-body-sm tabular-nums",
        activityTone(status),
      )}
    >
      <ActivityGlyph status={status} />
      {status === "running" ? (
        <Trans>Running</Trans>
      ) : status === "done" ? (
        <Trans>Done</Trans>
      ) : failed === step.count ? (
        <Trans>Failed</Trans>
      ) : stopped === step.count ? (
        <Trans>Stopped</Trans>
      ) : (
        <>
          {failed ? (
            <span>
              <Trans>{failed} failed</Trans>
            </span>
          ) : null}
          {stopped ? (
            <span className="text-muted-foreground">
              <Trans>{stopped} stopped</Trans>
            </span>
          ) : null}
          {succeeded ? (
            <span className="text-success">
              <Trans>{succeeded} done</Trans>
            </span>
          ) : null}
        </>
      )}
    </span>
  );
}

function StepRow({
  step,
  current,
  allDone,
}: {
  step: ToolStep;
  current: boolean;
  allDone: boolean;
}) {
  const content = (
    <>
      <ToolGlyph label={step.label} />
      <span
        dir="auto"
        className="min-w-0 flex-1 wrap-anywhere text-start text-body"
        title={step.label}
      >
        {step.label}
        {step.count > 1 ? ` ×${step.count}` : ""}
      </span>
      {allDone ? null : <StepResult step={step} current={current} />}
    </>
  );
  const row = "flex min-h-11 w-full min-w-0 flex-wrap items-center gap-3 px-4 py-2";
  if (!step.note) return <li className={row}>{content}</li>;
  return (
    <li>
      <Collapsible className="group/step">
        <CollapsibleTrigger
          className={cn(
            row,
            "cursor-pointer rounded-lg hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2",
          )}
        >
          {content}
          <ChevronRight
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground motion-safe:transition-transform group-data-open/step:rotate-90 rtl:rotate-180"
          />
        </CollapsibleTrigger>
        <CollapsibleContent hiddenUntilFound>
          <div
            className="mx-3 mb-3 rounded-lg bg-surface-header p-3 text-body wrap-anywhere"
            data-testid="tool-step-note"
          >
            <ChatMarkdown>{step.note}</ChatMarkdown>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}

export function ToolSteps({
  steps,
  currentIndex,
  allDone = false,
  limit,
}: {
  steps: readonly ToolStep[];
  currentIndex?: number;
  allDone?: boolean;
  limit?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const hidden =
    !expanded && limit !== undefined && steps.length > limit ? steps.length - limit : 0;
  const shown = hidden > 0 ? steps.slice(hidden) : steps;
  return (
    <div data-testid="tool-rows" className="border-t border-border">
      {hidden > 0 ? (
        <Button
          type="button"
          variant="link"
          size="sm"
          onClick={() => setExpanded(true)}
          className="mx-2 mt-1"
          data-testid="tool-rows-hidden"
        >
          <Plural value={hidden} one="+# earlier step" other="+# earlier steps" />
        </Button>
      ) : null}
      <ol className="m-0 list-none divide-y divide-border p-0">
        {shown.map((step, offset) => (
          <StepRow
            key={hidden + offset}
            step={step}
            current={hidden + offset === currentIndex}
            allDone={allDone}
          />
        ))}
      </ol>
    </div>
  );
}

type ToolActivityProps = {
  live: boolean;
  activityLabel?: string;
  steps: readonly ToolStep[];
  durationMs?: number;
};

/** The keyed default keeps manual toggles until the run changes phase. */
export function ToolActivityDisclosure(props: ToolActivityProps) {
  return <ToolPanel key={props.live ? "working" : "actions"} {...props} />;
}

function ToolPanel({ live, steps, durationMs, activityLabel }: ToolActivityProps) {
  const [open, setOpen] = useState(live);
  const duration = formatCompactDuration(durationMs);
  const { status, count, failed, stopped } = toolActivity(steps, live);
  if (!count) return null;
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      data-testid="tool-activity"
      data-live={live || undefined}
      data-status={status}
      className={cn(
        "group/activity w-88 min-w-0 max-w-full rounded-lg border bg-card text-foreground",
        status === "failed" ? "border-danger-edge" : "border-border",
      )}
    >
      <CollapsibleTrigger
        data-testid="tool-activity-trigger"
        className="flex min-h-12 w-full cursor-pointer flex-wrap items-center gap-3 rounded-lg px-4 py-2 text-body-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <span
          className={cn(
            "inline-flex items-center gap-3 font-medium text-body",
            status === "unknown" || (live && open) ? "text-foreground" : activityTone(status),
          )}
        >
          {status === "unknown" || (live && open) ? (
            <Activity aria-hidden className="size-4" />
          ) : (
            <ActivityGlyph status={status} />
          )}
          {live && open ? (
            <Trans>Activity</Trans>
          ) : live ? (
            <Trans>Working…</Trans>
          ) : failed ? (
            <Trans>{failed} failed</Trans>
          ) : stopped ? (
            <Trans>{stopped} stopped</Trans>
          ) : status === "done" ? (
            <Trans>Done</Trans>
          ) : (
            <Trans>Activity</Trans>
          )}
        </span>
        <span className="text-muted-foreground tabular-nums">
          <Plural value={count} one="# tool" other="# tools" />
        </span>
        {!live && duration ? (
          <span className="text-muted-foreground tabular-nums">{duration}</span>
        ) : null}
        <ChevronRight
          aria-hidden
          className="ms-auto size-4 shrink-0 text-muted-foreground motion-safe:transition-transform group-data-open/activity:rotate-90 rtl:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent hiddenUntilFound>
        <ToolSteps
          steps={steps}
          allDone={status === "done"}
          currentIndex={live && open ? steps.length - 1 : undefined}
          limit={live ? LIVE_TOOL_STEP_WINDOW : undefined}
        />
        {live && activityLabel ? (
          <div
            role="status"
            dir="auto"
            className="border-t border-border px-4 py-2 text-body-sm text-muted-foreground wrap-anywhere"
          >
            {activityLabel}
          </div>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}

export function StandaloneToolActivity(props: ToolActivityProps) {
  return (
    <div className="flex min-w-0 justify-start" data-testid="tool-activity-line">
      <ToolActivityDisclosure {...props} />
    </div>
  );
}

export function ToolOnlyNarration({
  blocks,
  live,
  activityLabel,
}: {
  blocks: readonly ThreadMessage["blocks"][number][];
  live: boolean;
  activityLabel?: string;
}) {
  return (
    <>
      {blocks.map((block, i) =>
        block.kind === "steps" ? (
          <StandaloneToolActivity
            key={i}
            live={live && i === blocks.length - 1}
            activityLabel={activityLabel}
            steps={block.steps}
            durationMs={block.durationMs}
          />
        ) : null,
      )}
    </>
  );
}
