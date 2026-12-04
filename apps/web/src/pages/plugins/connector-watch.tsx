import { Trans, useLingui } from "@lingui/react/macro";
import type { ConnectionCatalogItem } from "@rakazo/contracts";
import { WATCH_UNAVAILABLE } from "@rakazo/contracts";
import { Label, Switch } from "@rakazo/ui-web";
import { useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorCode, errorText } from "../../lib/query/user-error";

/** One switch that has the Chief of Staff watch an app for new items. Shown only when the app can be watched. */
export function ConnectorWatch({
  item,
  enabled,
}: {
  item: ConnectionCatalogItem;
  enabled: boolean;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const id = useId();
  const catalogKey = queries.connections.catalog.key();
  const change = useSave({
    save: (next: boolean, rpc) =>
      rpc.connections.watch({ connectorId: item.connectorId, provider: item.slug, enabled: next }),
    stale: [catalogKey, queries.routines.list.key()],
    // The app can no longer be watched, so read again which apps can.
    onFailed: (error) => {
      if (errorCode(error) === WATCH_UNAVAILABLE)
        return queryClient.invalidateQueries({ queryKey: catalogKey });
    },
  });
  return (
    <section data-testid="connection-watch" className="space-y-2">
      <div className="flex items-center justify-between gap-3 px-2">
        <Label htmlFor={id} className="text-body font-normal text-foreground">
          <Trans>Watch for new items</Trans>
        </Label>
        <Switch
          id={id}
          checked={enabled}
          disabled={change.pending}
          onCheckedChange={(next) => change.run(next)}
        />
      </div>
      {change.error ? (
        <p role="alert" className="px-2 text-body-sm text-destructive">
          {errorText(change.error, t`Could not update watching`)}
        </p>
      ) : null}
    </section>
  );
}
