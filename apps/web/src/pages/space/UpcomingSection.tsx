import { Trans, useLingui } from "@lingui/react/macro";
import { writeSaved } from "@rakazo/core/query";
import { Button, SectionHeading } from "@rakazo/ui-web";
import { X } from "@rakazo/ui-web/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";

const SHOWN = 5;

export function UpcomingSection({ botId }: { botId: string }) {
  const { i18n, t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const list = queries.upcoming.list.queryOptions({ input: { botId } });
  const items = useQuery(list).data ?? [];
  const [showAll, setShowAll] = useState(false);

  const cancel = useSave({
    stale: [list.queryKey],
    save: async (id: string, rpc) => {
      await rpc.upcoming.cancel({ botId, id });
      await writeSaved(queryClient, list.queryKey, (current) =>
        (current ?? []).filter((item) => item.id !== id),
      );
    },
  });

  if (!items.length && !cancel.error) return null;

  const shown = showAll ? items : items.slice(0, SHOWN);

  return (
    <div className="mt-6" data-testid="bot-upcoming">
      <SectionHeading variant="label" className="mb-2">
        <Trans>Coming up</Trans>
      </SectionHeading>
      <div className="rounded-xl bg-muted/50 p-4">
        {shown.map((item) => (
          <div
            key={item.id}
            className="group -mx-2.5 flex items-start gap-2 rounded-lg px-2.5 py-2 hover:bg-accent/50"
          >
            <div className="min-w-0 flex-1 break-words">
              <div className="text-start text-body-lg text-foreground" dir="auto">
                {item.name}
              </div>
              <div className="mt-0.5 text-body-sm text-muted-foreground">
                {new Date(item.runAt).toLocaleString(i18n.locale || "en", {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                })}
              </div>
            </div>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t`Cancel ${item.name}`}
              disabled={cancel.pending}
              onClick={() => cancel.run(item.id)}
              className="-mt-0.5 shrink-0 text-muted-foreground opacity-0 pointer-coarse:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 [@media(pointer:coarse)]:opacity-100"
            >
              <X />
            </Button>
          </div>
        ))}
        {items.length > shown.length ? (
          <Button
            variant="ghost"
            size="sm"
            className="mt-2 w-full text-muted-foreground"
            onClick={() => setShowAll(true)}
          >
            <Trans>Show more</Trans>
          </Button>
        ) : null}
      </div>
      {cancel.error ? (
        <div className="mt-2 text-body-sm text-destructive">{t`Could not cancel`}</div>
      ) : null}
    </div>
  );
}
