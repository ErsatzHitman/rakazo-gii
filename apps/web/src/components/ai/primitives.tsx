import { useNow } from "@rakazo/chat-ui/hooks";
import { cn } from "@rakazo/ui-web";
import { useState } from "react";
import { ActivityGlyph } from "./Activity";
import "./beautiful-ui.css";

/* Beautiful UI primitives — hand-ported from beautifului.dev
   (github.com/TurboKach/ai-native-react-components, MIT © 2026 Turbo).
   Loading and confirmation now use the shared motion and status treatments. */

/** Format wall-clock seconds since `startedAtMs` as `0.0s` / `1m 2.3s`. */
export function formatElapsed(startedAtMs: number, nowMs: number): string {
  const totalTenths = Math.round(Math.max(0, nowMs - startedAtMs) / 100);
  const minutes = Math.floor(totalTenths / 600);
  const seconds = (totalTenths % 600) / 10;
  if (minutes === 0) return `${seconds.toFixed(1)}s`;
  return `${minutes}m ${seconds.toFixed(1)}s`;
}

function useElapsed(startedAtMs?: number): string {
  const [mountedAt] = useState(() => Date.now());
  const now = useNow(1000);
  return formatElapsed(startedAtMs ?? mountedAt, now);
}

function DefaultLoadingState({ label, startedAt }: { label: string; startedAt?: number }) {
  const elapsed = useElapsed(startedAt);
  return (
    <>
      <ActivityGlyph status="running" />
      <span role="status" className="text-body font-medium">
        {label}
      </span>
      <span aria-hidden className="text-body-sm tabular-nums text-muted-foreground">
        {elapsed}
      </span>
    </>
  );
}

export function LoadingState({
  indicator,
  label = "working",
  startedAt,
}: {
  indicator?: React.ReactNode;
  label?: string;
  /** Epoch ms when the run started. Falls back to mount time when omitted. */
  startedAt?: number;
}) {
  if (indicator) {
    return (
      <span role="status" className="flex w-fit items-center gap-2.5">
        <span className="sr-only">{label}</span>
        {indicator}
      </span>
    );
  }
  return (
    <span className="flex w-fit items-center gap-2.5">
      <DefaultLoadingState label={label} startedAt={startedAt} />
    </span>
  );
}

/** A single draw on success. The label stays readable when motion is off. */
export function SuccessPop({ label }: { label: string }) {
  return (
    <span role="status" className="flex items-center gap-2">
      <svg
        aria-hidden
        className="size-5 shrink-0 text-success"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          className="motion-safe:animate-[bui-check_200ms_ease-out_both]"
          pathLength="1"
          strokeDasharray="1"
          d="M3 10l4 4 10-10"
        />
      </svg>
      <span className="text-body-sm font-medium text-success motion-safe:animate-in motion-safe:fade-in-0 duration-150">
        {label}
      </span>
    </span>
  );
}

/** Card shell for every card in the chat. */
export function BuiCard({ className, ...props }: React.ComponentPropsWithoutRef<"div">) {
  return <div {...props} className={cn("rounded-xl border border-border bg-card", className)} />;
}
