import type { ReactNode } from "react";
import { createElement } from "react";

type Action = { label: string; onPress: () => void; busy?: boolean };

/**
 * Stand-ins for the screen states in a screen's unit test: the words and the action a person
 * can use, without the native mark and the motion. A test replaces the real module with this
 * one: `vi.mock("…/components/ui/screen-state", () => import("…/screen-state.test-support"))`.
 */
export function EmptyState({
  title,
  detail,
  action,
  children,
}: {
  title: string;
  detail?: string;
  action?: Action;
  children?: ReactNode;
}) {
  return (
    <div data-state="empty">
      <span>{title}</span>
      {detail ? <span>{detail}</span> : null}
      {children}
      {action ? (
        <button type="button" disabled={action.busy} onClick={action.onPress}>
          {action.label}
        </button>
      ) : null}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div data-state="error">
      <span role="alert">{message}</span>
      {onRetry ? createElement("button", { type: "button", onClick: onRetry }, "Retry") : null}
    </div>
  );
}

export function LoadingState() {
  return <span data-state="loading" role="progressbar" />;
}

export function SkeletonList() {
  return <span data-state="loading" role="progressbar" aria-label="Loading" />;
}

export function Reveal({ style, children }: { style?: unknown; children: ReactNode }) {
  return <div data-style={JSON.stringify(style)}>{children}</div>;
}

export function useLoadedLate() {
  return false;
}
