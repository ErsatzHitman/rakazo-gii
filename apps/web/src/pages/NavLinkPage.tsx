import { useLingui } from "@lingui/react/macro";
import { navLinkSandbox } from "@rakazo/contracts";
import { buttonVariants } from "@rakazo/ui-web";
import { ChevronLeft } from "@rakazo/ui-web/icons";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { QueryFailure } from "../components/ErrorNotice";
import { PageLoading } from "../components/PageLoading";
import { WindowChrome } from "../components/WindowChrome";
import { desktopBridge } from "../lib/platform/desktop";
import { useSpaceQueries } from "../lib/query/query";

export function NavLinkPage() {
  const { t } = useLingui();
  const { linkId } = useParams();
  const { state } = useLocation();
  // The desktop renderer is not served from the deployment's origin, so the path would miss.
  const desktop = Boolean(desktopBridge());
  const read = useSpaceQueries().me.queryOptions();
  // Confirm the destination on every visit before loading a frame from an old menu.
  const me = useQuery({
    ...read,
    queryKey: [...read.queryKey, "nav-link", linkId],
    gcTime: 0,
    enabled: !desktop,
  });
  if (desktop) return <Navigate to="/app" replace />;
  // An API older than this field omits it, and replies are not parsed through MeSchema.
  const link = me.data?.navLinks?.find((candidate) => candidate.id === linkId);
  if (!link && (me.isPending || me.isFetching)) return <PageLoading />;
  if (!link && !me.isError) return <Navigate to="/app" replace />;
  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden bg-background text-foreground">
      <WindowChrome />
      <header className="flex items-center gap-3 border-b px-4 py-3">
        <Link
          to="/app"
          replace
          onClick={(event) => {
            if (state?.returnToPrevious !== true || event.button !== 0) return;
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            // Step back in the app, skipping any navigation inside the iframe.
            if (!window.navigation?.canGoBack) return;
            event.preventDefault();
            window.navigation.back();
          }}
          className={buttonVariants({ variant: "ghost", size: "icon" })}
          aria-label={t`Back`}
        >
          <ChevronLeft className="rtl:rotate-180" />
        </Link>
        <h1 className="min-w-0 flex-1 truncate font-title text-heading2 font-semibold text-foreground">
          {link?.label ?? t`Link`}
        </h1>
      </header>
      {link ? (
        <iframe
          key={link.id}
          title={link.label}
          src={link.path}
          sandbox={navLinkSandbox(link)}
          referrerPolicy="no-referrer"
          className="min-h-0 w-full flex-1 border-0"
        />
      ) : (
        <main className="mx-auto w-full max-w-3xl overflow-y-auto px-4 py-6">
          <QueryFailure query={me} fallback={t`Could not load this page.`} />
        </main>
      )}
    </div>
  );
}
