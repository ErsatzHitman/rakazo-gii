import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import { CircleAlert, TriangleAlert } from "@rakazo/ui-web/icons";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { ErrorDetails } from "../lib/query/user-error";
import { errorDetails } from "../lib/query/user-error";

/** Inline failures stay brief; documented recovery instructions open only on request. */
export function ErrorNotice({ error, children }: { error: ErrorDetails; children?: ReactNode }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-xl border border-danger-edge bg-card p-4 text-body text-foreground"
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-danger-bg text-destructive">
        <CircleAlert aria-hidden size={20} />
      </span>
      <span className="min-w-0 flex-1 basis-44 wrap-anywhere">{error.message}</span>
      {error.helpUrl ? (
        <a
          href={error.helpUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-link underline underline-offset-4"
        >
          <Trans>Troubleshoot</Trans>
        </a>
      ) : null}
      {children}
    </div>
  );
}

/** Keep the previous result readable if only a refresh failed. */
export function QueryFailure({
  query,
  fallback,
}: {
  query: Pick<
    UseQueryResult,
    "error" | "isFetching" | "isRefetchError" | "dataUpdatedAt" | "refetch"
  >;
  fallback?: string;
}) {
  const { t, i18n } = useLingui();
  const error = errorDetails(query.error, fallback);
  const retry = (
    <Button
      size="sm"
      variant="outline"
      pendingLabel={query.isFetching ? t`Loading…` : undefined}
      onClick={() => void query.refetch()}
    >
      <Trans>Try again</Trans>
    </Button>
  );
  if (!query.isRefetchError) return <ErrorNotice error={error}>{retry}</ErrorNotice>;
  const synced = new Date(query.dataUpdatedAt);
  const timestamp = synced.toLocaleString(i18n?.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 rounded-lg bg-warning-bg p-3 text-body-sm text-foreground"
    >
      <TriangleAlert aria-hidden size={20} className="shrink-0 text-warning" />
      <div className="min-w-0 flex-1 basis-44">
        <p className="font-semibold">
          <Trans>May be out of date</Trans>
        </p>
        <p className="wrap-anywhere">{error.message}</p>
        <time dateTime={synced.toISOString()}>
          <Trans>Last synced {timestamp}</Trans>
        </time>
      </div>
      {retry}
    </div>
  );
}
