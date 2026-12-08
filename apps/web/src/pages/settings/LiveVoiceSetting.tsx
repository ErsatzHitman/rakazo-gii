import { useLingui } from "@lingui/react/macro";
import type { SettingsScope } from "@rakazo/contracts";
import { Switch } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { SettingsRow } from "../../components/settings/SettingsRows";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";

/** Live calls on the caller's own key cost more than a spoken reply, so they are opt-in. */
export function LiveVoiceSetting({ scope }: { scope: SettingsScope }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const status = useQuery(queries.voice.status.queryOptions({ input: { scope } })).data;
  const save = useSave({
    save: (enabled: boolean, rpc) => rpc.voice.live.setOptIn({ scope, enabled }),
    stale: [queries.voice.status.queryKey()],
  });
  if (status?.live?.funding !== "user") return null;
  return (
    <SettingsRow
      label={t`Live voice calls`}
      control={
        <Switch
          aria-label={t`Live voice calls`}
          checked={save.pending ? Boolean(save.input) : status.live.optedIn}
          disabled={save.pending}
          onCheckedChange={(enabled) => save.run(enabled)}
        />
      }
    >
      {save.error ? (
        <p role="alert" className="mt-2 text-body-sm text-destructive">
          {errorText(save.error, t`Could not save`)}
        </p>
      ) : null}
    </SettingsRow>
  );
}
