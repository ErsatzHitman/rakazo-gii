import { Trans, useLingui } from "@lingui/react/macro";
import type { ComputerProviderSettings as Settings } from "@rakazo/contracts";
import { writeSaved } from "@rakazo/core/query";
import { Button, Field, FieldLabel, Input, OptionSelect, Spinner } from "@rakazo/ui-web";
import { Unplug } from "@rakazo/ui-web/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import type { RpcClient } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import { SuccessPop } from "../ai/primitives";
import { QueryFailure } from "../ErrorNotice";

type Draft = { provider: string; values: Record<string, string> };

// The RPC client hands out a new object on every property read, so pick by scope, never hold it.
function settingsApi(client: RpcClient, scope: "deployment" | "account") {
  return scope === "account" ? client.computerProvider.account : client.computerProvider;
}

// Field labels come from the server in English; translate the ones the registry uses.
function useFieldLabel() {
  const { t } = useLingui();
  const labels: Record<string, string> = {
    accessKeyId: t`Access key ID`,
    accessKeySecret: t`Access key secret`,
    apiKey: t`API key`,
    apiToken: t`API token`,
    apiUrl: t`API URL`,
    baseUrl: t`API URL`,
    desktopId: t`Desktop ID`,
    endUserId: t`End user ID`,
    environmentId: t`Environment ID`,
    mcpToken: t`Gateway token`,
    mcpUrl: t`Gateway URL`,
    org: t`Organization`,
    region: t`Region`,
    regionId: t`Region`,
    rootfs: t`Root filesystem`,
    shape: t`Shape`,
    target: t`Target`,
    template: t`Template`,
  };
  return (field: { key: string; label: string }) => labels[field.key] ?? field.label;
}

function draftFrom(settings: Settings): Draft {
  return { provider: settings.provider, values: settings.values };
}

export function ComputerProviderSettings({
  scope,
  onProviderChange,
}: {
  scope: "deployment" | "account";
  onProviderChange?: (sandboxProvider: string) => void;
}) {
  const { t } = useLingui();
  const fieldLabel = useFieldLabel();
  const selectId = useId();
  const [edits, setEdits] = useState<Draft | null>(null);
  const [saved, setSaved] = useState(false);
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const options = (
    scope === "account" ? queries.computerProvider.account : queries.computerProvider
  ).get.queryOptions();
  const query = useQuery({ ...options, gcTime: 0, retry: false });
  const settings = query.data;
  const save = useSave({
    save: async (next: Draft, client) => {
      const updated = await settingsApi(client, scope).update(next);
      await writeSaved(queryClient, options.queryKey, () => updated);
      return updated;
    },
    // The deployment's provider is part of the account read.
    stale: scope === "deployment" ? [queries.me.key()] : [],
    onSaved: (next) => {
      setEdits(null);
      setSaved(true);
      // An account's choice covers only its Team Computers, never what the deployment runs.
      if (scope === "deployment")
        onProviderChange?.(next.provider === "default" ? next.defaultProvider : next.provider);
    },
  });
  const signIn = useSave({
    save: (provider: string, client) => client.computerProvider.account.signIn.begin({ provider }),
    // The provider sends the browser back to the callback page, which finishes the connection.
    onSaved: ({ url }) => window.location.assign(url),
    closesScreen: true,
  });
  const pending = save.pending || signIn.pending;

  if (!settings?.providers.length) {
    if (query.isError)
      return <QueryFailure query={query} fallback={t`Could not load computer settings`} />;
    return query.isPending || query.isFetching ? (
      <Spinner aria-label={t`Loading computer settings…`} className="text-muted-foreground" />
    ) : null;
  }

  const draft = edits ?? draftFrom(settings);
  const set = (patch: Partial<Draft>) => {
    setSaved(false);
    setEdits({ ...draft, ...patch });
  };
  const descriptor = settings.providers.find((provider) => provider.id === draft.provider);
  // A provider the account signs in to takes no keys here; signing in saves it.
  const signsIn = scope === "account" && descriptor?.capabilities.signIn;
  const signedIn = draft.provider === settings.provider ? settings.signedIn : null;
  return (
    <>
      <form
        className="mt-4 grid gap-3"
        data-testid="computer-provider-settings"
        onSubmit={(event) => {
          event.preventDefault();
          save.run(draft);
        }}
      >
        {/* Edits made while a save is in flight would be replaced by what it saved. */}
        <fieldset className="contents" disabled={pending}>
          <Field>
            <FieldLabel htmlFor={selectId}>
              {scope === "deployment" ? (
                <Trans>Everyone's computers run on</Trans>
              ) : (
                <Trans>My computers run on</Trans>
              )}
            </FieldLabel>
            <OptionSelect
              id={selectId}
              value={draft.provider}
              onValueChange={(provider) =>
                set({
                  provider,
                  values: provider === settings.provider ? settings.values : {},
                })
              }
              options={[
                { value: "default", label: t`Default` },
                ...settings.providers.map((provider) => ({
                  value: provider.id,
                  label: provider.displayName,
                })),
              ]}
            />
          </Field>
          {signsIn
            ? null
            : descriptor?.fields.map((field) => {
                const saved =
                  draft.provider === settings.provider &&
                  settings.savedSecrets[field.key] &&
                  !descriptor.fields.some(
                    (candidate) =>
                      candidate.kind === "url" &&
                      draft.values[candidate.key] !== settings.values[candidate.key],
                  );
                const change = (value: string) =>
                  set({ values: { ...draft.values, [field.key]: value } });
                return field.kind === "select" ? (
                  <Field key={field.key}>
                    <FieldLabel htmlFor={`${selectId}-${field.key}`}>
                      {fieldLabel(field)}
                    </FieldLabel>
                    <OptionSelect
                      id={`${selectId}-${field.key}`}
                      value={draft.values[field.key] || (field.required ? null : "")}
                      onValueChange={change}
                      required={field.required}
                      className="w-fit"
                      options={[
                        ...(field.required ? [] : [{ value: "", label: t`Default` }]),
                        ...(field.options ?? []),
                      ]}
                    />
                  </Field>
                ) : (
                  <TextField
                    key={field.key}
                    label={fieldLabel(field)}
                    value={draft.values[field.key] ?? ""}
                    onChange={change}
                    required={field.required && !saved}
                    secret={field.kind === "secret"}
                    type={field.kind === "url" ? "url" : "text"}
                    placeholder={saved ? t`Saved` : undefined}
                  />
                );
              })}
        </fieldset>
        {save.error ? (
          <p role="alert" className="text-body-sm text-destructive">
            {errorText(save.error, t`Could not save computer settings`)}
          </p>
        ) : null}
        {signIn.error ? (
          <p role="alert" className="text-body-sm text-destructive">
            {errorText(signIn.error, t`Could not start signing in`)}
          </p>
        ) : null}
        <div className="flex items-center gap-3">
          {signsIn && descriptor ? (
            signedIn === "active" ? (
              // Ending the sign-in sends the account's computers back to the deployment.
              <Button
                type="button"
                size="sm"
                variant="destructive-secondary"
                disabled={pending}
                onClick={() => save.run({ provider: "default", values: {} })}
              >
                <Unplug data-icon="inline-start" />
                <Trans>Disconnect</Trans>
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                disabled={pending}
                onClick={() => signIn.run(descriptor.id)}
              >
                {signedIn === "expired" ? (
                  <Trans>Sign in to {descriptor.displayName} again</Trans>
                ) : (
                  <Trans>Sign in to {descriptor.displayName}</Trans>
                )}
              </Button>
            )
          ) : (
            <Button type="submit" size="sm" disabled={pending}>
              <Trans>Save</Trans>
            </Button>
          )}
          {saved ? <SuccessPop label={t`Saved`} /> : null}
        </div>
      </form>
      {scope === "deployment" &&
      settings.providers.some((provider) => provider.capabilities.perAccount) ? (
        <ComputerProviderSettings scope="account" />
      ) : null}
    </>
  );
}

function TextField({
  label,
  value,
  onChange,
  placeholder,
  required,
  secret,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  secret?: boolean;
  type?: "text" | "url";
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        type={secret ? "password" : type}
        autoComplete={secret ? "off" : undefined}
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        required={required}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}
