import { Trans } from "@lingui/react/macro";
import { Button, Skeleton } from "@rakazo/ui-web";
import { CircleAlert } from "@rakazo/ui-web/icons";

/** Why a page is not showing where it should, and what the user can do next. */
export function PageNotice({
  title,
  detail,
  onRetry,
  onClose,
}: {
  title: string;
  detail: string;
  onRetry?: () => void;
  onClose?: () => void;
}) {
  return (
    <div
      role="alert"
      className="absolute inset-0 grid place-items-center overflow-y-auto bg-background p-4 text-center"
    >
      <div className="flex max-w-[360px] flex-col items-center gap-3 rounded-xl border border-danger-edge bg-card p-6">
        <span className="grid size-8 place-items-center rounded-full bg-danger-bg text-destructive">
          <CircleAlert aria-hidden size={20} />
        </span>
        <h2 className="text-heading3 font-semibold text-foreground">{title}</h2>
        <p className="text-body text-muted-foreground">{detail}</p>
        <div className="mt-1 flex flex-wrap justify-center gap-2">
          {onRetry ? (
            <Button onClick={onRetry}>
              <Trans>Try again</Trans>
            </Button>
          ) : null}
          {onClose ? (
            <Button variant="outline" onClick={onClose}>
              <Trans>Back to chat</Trans>
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** The page's shape while it draws: a title bar and a few blocks, still under reduced motion. */
export function PageLoading() {
  return (
    <>
      <span role="status" className="sr-only">
        <Trans>Loading page…</Trans>
      </span>
      <div
        aria-hidden="true"
        data-testid="page-loading"
        className="pointer-events-none absolute inset-0 flex justify-center bg-card px-6 pt-12"
      >
        <div className="flex w-full max-w-[720px] flex-col gap-4">
          <Skeleton className="h-8 w-2/5 rounded-sm" />
          <Skeleton className="h-4 w-3/5 rounded-[6px]" />
          <div className="mt-4 grid grid-cols-3 gap-3">
            <Skeleton className="h-20 rounded-lg" />
            <Skeleton className="h-20 rounded-lg" />
            <Skeleton className="h-20 rounded-lg" />
          </div>
          <Skeleton className="h-48 rounded-lg" />
        </div>
      </div>
    </>
  );
}
