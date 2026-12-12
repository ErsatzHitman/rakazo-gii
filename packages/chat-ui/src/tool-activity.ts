import type { MessageBlock } from "@rakazo/contracts";
import type { ToolStep } from "@rakazo/core";

export const TOOL_ACTIVITY_STORAGE_KEY = "rakazo.showToolActivity";
export const LIVE_TOOL_STEP_WINDOW = 6;

export type ActivityStatus = "running" | "failed" | "stopped" | "done" | "unknown";

/** Activity progress describes the last tool, so it shares that panel's one live indicator. */
export function currentToolPanel(message: { id: string; blocks: readonly MessageBlock[] }) {
  if (!message.id.startsWith("progress:")) return undefined;
  const last = message.blocks.findLast((block) => block.kind !== "progress" || !block.activity);
  return last?.kind === "steps" && last.steps.length ? last : undefined;
}

/** Labels are public display names. Never look inside the query, command or reply for a tool identity. */
export function toolActivityIcon(label: string) {
  const name = label.split(":", 1)[0]!.toLowerCase().replaceAll("_", " ");
  if (/\b(?:mail|e-?mails?|inbox|mailbox|messages?)\b/.test(name)) return "mail";
  if (/\b(?:web|browser|page|url)\b/.test(name)) return "web";
  if (/\b(?:calendars?|events?|meetings?|schedule)\b/.test(name)) return "calendar";
  if (/\b(?:time|clock|zones?)\b/.test(name)) return "time";
  if (/\b(?:draft|compose|edit)\b/.test(name)) return "draft";
  if (/\b(?:find|search|searching|lookup)\b/.test(name)) return "search";
  if (/\b(?:shell|terminal|running)\b/.test(name)) return "terminal";
  if (/\b(?:files?|documents?|folders?|reading|writing)\b/.test(name)) return "file";
  if (/\b(?:computer|screen)\b/.test(name)) return "computer";
  if (/\b(?:specialist|helper|subagent|delegating)\b/.test(name)) return "agent";
  return "tool";
}

export function toolStepStatus({ count, outcomes }: ToolStep, current: boolean): ActivityStatus {
  if (outcomes?.failed) return "failed";
  if (outcomes?.stopped) return "stopped";
  if (outcomes?.succeeded === count) return "done";
  return current ? "running" : "unknown";
}

/** A previous step has no implied result. Older transcripts often have no outcomes at all. */
export function toolActivity(steps: readonly ToolStep[], live: boolean) {
  let count = 0;
  let failed = 0;
  let stopped = 0;
  let succeeded = 0;
  for (const step of steps) {
    count += step.count;
    failed += step.outcomes?.failed ?? 0;
    stopped += step.outcomes?.stopped ?? 0;
    succeeded += step.outcomes?.succeeded ?? 0;
  }
  const status: ActivityStatus = live
    ? "running"
    : failed
      ? "failed"
      : stopped
        ? "stopped"
        : succeeded > 0 && succeeded === count
          ? "done"
          : "unknown";
  return { count, failed, stopped, succeeded, status };
}
