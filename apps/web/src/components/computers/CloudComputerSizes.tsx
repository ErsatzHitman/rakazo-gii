import { Trans, useLingui } from "@lingui/react/macro";
import type { CloudComputers, ComputerSize } from "@rakazo/contracts";
import {
  applySavedCloudComputerSize,
  ComputerSizeSchema,
  computerSizeChoice,
} from "@rakazo/contracts";
import { writeSaved } from "@rakazo/core/query";
import { computerName, computerSizeLabel } from "@rakazo/i18n/computer-usage";
import { Button, OptionSelect } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { SettingsGroup, SettingsRow } from "../settings/SettingsRows";

export function useCloudComputers() {
  return useQuery(useSpaceQueries().cloudComputers.list.queryOptions());
}

/** Each of the Space's cloud computers with the size it starts at next. */
export function CloudComputerSizes({ cloud }: { cloud: ReturnType<typeof useCloudComputers> }) {
  const { data, error, isFetching, refetch } = cloud;
  if (!data?.computers.length && error) {
    return (
      <SettingsGroup title={<Trans>Cloud computers</Trans>} data-testid="cloud-computers">
        <SettingsRow
          label={
            <p className="text-destructive" role="alert">
              <Trans>Could not load</Trans>
            </p>
          }
          control={
            <Button
              variant="secondary"
              size="sm"
              disabled={isFetching}
              onClick={() => void refetch()}
            >
              <Trans>Retry</Trans>
            </Button>
          }
        />
      </SettingsGroup>
    );
  }
  if (!data?.computers.length) return null;
  return (
    <SettingsGroup title={<Trans>Cloud computers</Trans>} data-testid="cloud-computers">
      {data.computers.map((computer) => (
        <CloudComputerRow
          key={computer.id}
          computer={computer}
          available={data.available}
          canManage={data.canManage}
        />
      ))}
    </SettingsGroup>
  );
}

function CloudComputerRow({
  computer,
  available,
  canManage,
}: {
  computer: CloudComputers["computers"][number];
  available: readonly ComputerSize[];
  canManage: boolean;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const cloudKey = queries.cloudComputers.list.queryKey();
  const [changed, setChanged] = useState(false);
  const change = useSave({
    stale: [queries.cloudComputers.list.key()],
    save: async (size: ComputerSize, rpc) => {
      const saved = await rpc.cloudComputers.setSize({ computerId: computer.id, size });
      await writeSaved(queryClient, cloudKey, (listed) =>
        applySavedCloudComputerSize(listed, computer.id, size),
      );
      return saved;
    },
    onSaved: () => setChanged(true),
  });
  const name = computerName(computer);
  const shown = (change.pending ? change.input : undefined) ?? computer.size;
  const options = ComputerSizeSchema.options
    .filter((size) => available.includes(size) || size === shown)
    .map((size) => ({ value: size, label: computerSizeLabel(size) }));

  return (
    <SettingsRow
      label={<p className="break-words">{name}</p>}
      control={
        canManage ? (
          <OptionSelect
            className="w-auto min-w-32 shrink-0"
            size="sm"
            aria-label={t`Size of ${name}`}
            data-testid={`computer-size-${computer.id}`}
            value={shown}
            options={options}
            disabled={change.pending}
            onValueChange={(size) => {
              change.reset();
              setChanged(false);
              if (computerSizeChoice(size, computer, available) === "save") change.run(size);
            }}
          />
        ) : (
          <span className="text-body text-muted-foreground">
            {computerSizeLabel(computer.size)}
          </span>
        )
      }
    >
      {changed ? (
        <p className="mt-2 text-body-sm text-muted-foreground" role="status">
          <Trans>Applies on its next start.</Trans>
        </p>
      ) : null}
      {change.error ? (
        <p className="mt-2 text-body-sm text-destructive" role="alert">
          <Trans>Could not change computer size</Trans>
        </p>
      ) : null}
    </SettingsRow>
  );
}
