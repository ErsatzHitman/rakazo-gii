import { Trans, useLingui } from "@lingui/react/macro";
import type { SpecialistProfile, UpdateSpecialistProfileInput } from "@rakazo/contracts";
import {
  SPECIALIST_DESCRIPTION_MAX,
  SPECIALIST_INSTRUCTIONS_MAX,
  SPECIALIST_NAME_MAX,
  SPECIALIST_PROFILE_ERROR_CODES,
} from "@rakazo/contracts";
import { normalizeSpecialistName } from "@rakazo/core";
import { Button, Field, FieldGroup, FieldLabel, Input, Spinner, Textarea } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorCode, errorText } from "../../lib/query/user-error";
import { SettingsPageHeader } from "../settings/SettingsPageHeader";
import { SettingsGroup, SettingsRow } from "../settings/SettingsRows";

/** One specialist: its name, description and instructions, and whether it is retired. */
export function SpecialistProfileDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const profile = useQuery(queries.specialistProfiles.get.queryOptions({ input: { id } }));
  if (profile.data)
    return <ProfileEditor key={profile.data.id} profile={profile.data} onBack={onBack} />;
  return (
    <div className="space-y-6">
      <SettingsPageHeader title={t`Specialists`} onBack={onBack} />
      {profile.isError ? (
        <p role="alert" className="text-body-sm text-destructive">
          {errorText(profile.error, t`Could not load`)}
        </p>
      ) : (
        <Spinner />
      )}
    </div>
  );
}

type Draft = { name?: string; description?: string; instructions?: string };

function ProfileEditor({ profile, onBack }: { profile: SpecialistProfile; onBack: () => void }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const ids = { name: useId(), description: useId(), instructions: useId() };
  // Fields the person has not touched follow the saved profile, so a Chief update shows without losing their edits.
  const [edited, setEdited] = useState<Draft>({});
  const name = edited.name ?? profile.name;
  const description = edited.description ?? profile.description;
  const instructions = edited.instructions ?? profile.instructions;
  const stale = [queries.specialistProfiles.list.key(), queries.specialistProfiles.get.key()];
  const save = useSave({
    save: (update: UpdateSpecialistProfileInput, rpc) => rpc.specialistProfiles.update(update),
    onSaved: () => setEdited({}),
    stale,
  });
  const retire = useSave({
    save: (_: undefined, rpc) => rpc.specialistProfiles.retire({ id: profile.id }),
    stale,
  });
  const restore = useSave({
    save: (_: undefined, rpc) => rpc.specialistProfiles.restore({ id: profile.id }),
    stale,
  });

  const changes = {
    ...(normalizeSpecialistName(name) !== profile.name
      ? { name: normalizeSpecialistName(name) }
      : {}),
    ...(description.trim() !== profile.description ? { description: description.trim() } : {}),
    ...(instructions.trim() !== profile.instructions ? { instructions: instructions.trim() } : {}),
  };
  const changed = Object.keys(changes).length > 0;
  const complete = Boolean(name.trim() && description.trim() && instructions.trim());
  const retired = Boolean(profile.retiredAt);
  const pending = save.pending || retire.pending || restore.pending;
  const failure = save.error ?? retire.error ?? restore.error;
  const failureText = !failure
    ? null
    : errorCode(failure) === SPECIALIST_PROFILE_ERROR_CODES.nameTaken
      ? t`That name is taken`
      : errorText(failure, t`Could not save`);
  const toggle = retired ? restore : retire;

  return (
    <div data-testid="specialist-profile" className="space-y-6">
      <SettingsPageHeader
        title={profile.name}
        subtitle={retired ? <Trans>Retired</Trans> : undefined}
        onBack={onBack}
        trailing={
          profile.canEdit ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => toggle.run(undefined)}
            >
              {retired ? <Trans>Restore</Trans> : <Trans>Retire</Trans>}
            </Button>
          ) : null
        }
      />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (complete && changed) save.run({ id: profile.id, ...changes });
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={ids.name}>
              <Trans>Name</Trans>
            </FieldLabel>
            <Input
              id={ids.name}
              dir="auto"
              value={name}
              maxLength={SPECIALIST_NAME_MAX}
              readOnly={!profile.canEdit}
              onChange={(event) => setEdited((now) => ({ ...now, name: event.target.value }))}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.description}>
              <Trans>Description</Trans>
            </FieldLabel>
            <Input
              id={ids.description}
              dir="auto"
              value={description}
              maxLength={SPECIALIST_DESCRIPTION_MAX}
              readOnly={!profile.canEdit}
              onChange={(event) =>
                setEdited((now) => ({ ...now, description: event.target.value }))
              }
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.instructions}>
              <Trans>Instructions</Trans>
            </FieldLabel>
            <Textarea
              id={ids.instructions}
              dir="auto"
              rows={10}
              value={instructions}
              maxLength={SPECIALIST_INSTRUCTIONS_MAX}
              readOnly={!profile.canEdit}
              onChange={(event) =>
                setEdited((now) => ({ ...now, instructions: event.target.value }))
              }
            />
          </Field>
          {profile.canEdit ? (
            <Field orientation="horizontal">
              <Button
                type="submit"
                size="sm"
                disabled={pending || !complete || !changed}
                pendingLabel={pending ? <Trans>Saving…</Trans> : undefined}
              >
                <Trans>Save</Trans>
              </Button>
            </Field>
          ) : null}
        </FieldGroup>
      </form>
      {failureText ? (
        <p role="alert" className="text-body-sm text-destructive">
          {failureText}
        </p>
      ) : null}
      {profile.skills.length ? (
        <SettingsGroup>
          <SettingsRow
            label={<Trans>Skills</Trans>}
            control={
              <span dir="auto" className="truncate text-body-sm text-muted-foreground">
                {profile.skills.join(", ")}
              </span>
            }
          />
        </SettingsGroup>
      ) : null}
    </div>
  );
}
