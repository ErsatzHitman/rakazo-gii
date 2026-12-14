import { Trans, useLingui } from "@lingui/react/macro";
import { Button, buttonVariants } from "@rakazo/ui-web";
import { ChevronLeft, ChevronRight } from "@rakazo/ui-web/icons";
import { cn } from "@rakazo/ui-web/lib/utils";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { ErrorNotice } from "../../components/ErrorNotice";
import { PageLoading } from "../../components/PageLoading";
import { WindowChrome } from "../../components/WindowChrome";
import { useSpaceQueries } from "../../lib/query/query";
import { errorDetails } from "../../lib/query/user-error";

export function AdminPage() {
  return (
    <AdminLayout title={<Trans>Admin</Trans>} backTo="/app">
      <nav className="space-y-1">
        <Link
          to="/admin/plugins"
          state={{ fromAdmin: true }}
          className={cn(buttonVariants({ variant: "ghost", size: "xl" }), "w-full justify-between")}
        >
          <Trans>Plugin submissions</Trans>
          <ChevronRight aria-hidden="true" className="text-muted-foreground rtl:rotate-180" />
        </Link>
      </nav>
    </AdminLayout>
  );
}

export function AdminLayout({
  title,
  backTo,
  children,
}: {
  title: ReactNode;
  backTo: "/app" | "/admin";
  children: ReactNode;
}) {
  const { t } = useLingui();
  const { state } = useLocation();
  const navigate = useNavigate();
  const me = useQuery(useSpaceQueries().me.queryOptions());
  if (me.isPending) return <PageLoading />;
  if (!me.isLoadingError && !me.data?.isAdmin) return <Navigate to="/app" replace />;

  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden bg-background text-foreground">
      <WindowChrome />
      <header className="flex items-center gap-3 border-b px-4 py-3">
        <Link
          to={backTo}
          replace
          onClick={(event) => {
            if (!state?.fromAdmin || event.button !== 0) return;
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault();
            void navigate(-1);
          }}
          className={buttonVariants({ variant: "ghost", size: "icon" })}
          aria-label={t`Back`}
        >
          <ChevronLeft className="rtl:rotate-180" />
        </Link>
        <h1 className="min-w-0 wrap-anywhere font-title text-heading2 font-semibold text-foreground">
          {title}
        </h1>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-4 py-6">
          {me.isLoadingError ? (
            <ErrorNotice error={errorDetails(me.error, t`Could not check admin access`)}>
              <Button
                variant="outline"
                size="sm"
                disabled={me.isFetching}
                onClick={() => void me.refetch()}
              >
                <Trans>Retry</Trans>
              </Button>
            </ErrorNotice>
          ) : (
            children
          )}
        </div>
      </main>
    </div>
  );
}
