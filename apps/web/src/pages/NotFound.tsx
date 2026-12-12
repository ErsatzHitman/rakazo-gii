import { Trans } from "@lingui/react/macro";
import { buttonVariants, GiiMark } from "@rakazo/ui-web";
import { Link } from "react-router-dom";
import { WindowChrome } from "../components/WindowChrome";
import { desktopBridge, windowChromeKind } from "../lib/platform/desktop";

export function NotFoundPage() {
  const hasWindowChrome = windowChromeKind(desktopBridge()) !== "none";
  return (
    <div className="flex min-h-full flex-col bg-background" data-rakazo-surface="not-found">
      {hasWindowChrome ? (
        <div className="app-drag flex gap-2 px-5 py-[18px]">
          <WindowChrome />
        </div>
      ) : null}
      <main className="flex flex-1 flex-col items-center justify-center gap-6 px-4 pb-16 text-center">
        <GiiMark size={28} />
        <div className="flex flex-col items-center gap-2">
          <p className="font-mono text-body text-muted-foreground">404</p>
          <h1 className="font-title text-display font-semibold text-foreground">
            <Trans>Page not found</Trans>
          </h1>
        </div>
        <Link to="/" className={buttonVariants({ size: "lg", className: "app-no-drag" })}>
          <Trans>Go home</Trans>
        </Link>
      </main>
    </div>
  );
}
