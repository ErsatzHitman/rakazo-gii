import { Trans, useLingui } from "@lingui/react/macro";
import { signInMcpServers } from "@rakazo/core";
import { Button, Disclosure, Input } from "@rakazo/ui-web";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { connectMcpEndpoint } from "../../lib/integrations/mcp-connect";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { useBoundSpaceId, useSpaceRpc } from "../../lib/query/space-rpc";
import { errorDetails } from "../../lib/query/user-error";
import { ErrorNotice } from "../ErrorNotice";

type Connection = Parameters<typeof connectMcpEndpoint>[0];

/** Personal MCP connections never configure deployment-wide provider credentials. */
export function IntegrationSetup({ onDone, botId }: { onDone?: () => void; botId?: string }) {
  const { t } = useLingui();
  const [endpoint, setEndpoint] = useState("");
  const [query, setQuery] = useState("");
  const rpc = useSpaceRpc();
  const spaceId = useBoundSpaceId();
  const queries = useSpaceQueries();
  const search = useMutation({
    // A manual search should fail offline, not run later on reconnect.
    networkMode: "always",
    mutationFn: (text: string) =>
      rpc.capabilities.catalogSearch({ query: text, usePublicCatalog: true }),
  });
  const remoteResults = signInMcpServers(search.data?.results ?? []);
  const [connected, setConnected] = useState<Connection[]>([]);
  const connect = useSave({
    save: (input: Connection, client) => connectMcpEndpoint(input, client, spaceId),
    stale: [queries.mcp.servers.list.key(), queries.mcp.assignments.key()],
    onSaved: (result, input) => {
      if (result !== "cancelled") setConnected((current) => [...current, input]);
    },
  });
  const busy = search.isPending || connect.pending;
  const failedEndpoint = connect.error && connect.input?.endpoint;
  const showFailure =
    failedEndpoint &&
    connect.input?.botId === botId &&
    (failedEndpoint === endpoint.trim() ||
      remoteResults.some((item) => item.endpoint === failedEndpoint));
  const error = search.error ?? (showFailure ? connect.error : null);

  return (
    <div className="space-y-6">
      <h1 className="font-title text-display font-semibold text-foreground">
        <Trans>Add MCP server</Trans>
      </h1>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || !query.trim()) return;
          connect.reset();
          search.mutate(query.trim());
        }}
      >
        <Input
          aria-label={t`Search apps`}
          placeholder={t`Search apps`}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            // Detach from any pending request as soon as its text is edited.
            search.reset();
            connect.reset();
          }}
        />
        <Button type="submit" disabled={busy || !query.trim()}>
          <Trans>Search integrations.sh</Trans>
        </Button>
      </form>
      {remoteResults.map((result) => {
        const assigned = connected.some(
          (item) => item.botId === botId && item.endpoint === result.endpoint,
        );
        return (
          <div key={result.endpoint} className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate">{result.name}</span>
            <Button
              variant="outline"
              disabled={busy || assigned}
              onClick={() => connect.run({ ...result, botId })}
            >
              {assigned ? t`Connected` : t`Connect`}
            </Button>
          </div>
        );
      })}
      {search.isSuccess && !remoteResults.length ? (
        <p className="text-body text-muted-foreground">
          <Trans>No remote MCP servers found</Trans>
        </p>
      ) : null}
      <Disclosure
        className="text-body text-muted-foreground"
        summary={<Trans>Add server URL</Trans>}
      >
        <div className="mt-3 space-y-3">
          <Input
            aria-label={t`Server URL`}
            value={endpoint}
            onChange={(event) => {
              setEndpoint(event.target.value);
              connect.reset();
            }}
            placeholder="https://example.com/mcp"
          />
          <Button
            disabled={busy || !endpoint.trim()}
            onClick={() => {
              if (search.error) search.reset();
              connect.run({ name: "MCP server", endpoint: endpoint.trim(), botId });
            }}
          >
            <Trans>Connect</Trans>
          </Button>
        </div>
      </Disclosure>
      {error ? <ErrorNotice error={errorDetails(error, t`Could not connect`)} /> : null}
      {onDone ? (
        <Button disabled={busy} onClick={onDone}>
          <Trans>Continue</Trans>
        </Button>
      ) : null}
    </div>
  );
}
