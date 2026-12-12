import { Trans, useLingui } from "@lingui/react/macro";
import {
  credentialForModel,
  modelDefaultThinkingLevel,
  modelThinkingLevels,
  routineSpecialistOptions,
} from "@rakazo/core";
import { thinkingLevelLabel } from "@rakazo/i18n/thinking-level";
import {
  Button,
  Field,
  FieldGroup,
  FieldLabel,
  OptionSelect,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SwitchField,
} from "@rakazo/ui-web";
import { SlidersHorizontal } from "@rakazo/ui-web/icons";
import { useQuery } from "@tanstack/react-query";
import { Notice } from "../../../components/Notice";
import { connectedModelOptions, parseModelOptionKey } from "../../../lib/models/model-catalog";
import { useSpaceQueries } from "../../../lib/query/query";
import type { RoutineDraftState } from "../../../lib/routines/routine-draft";
import { routineDraftEventTriggered } from "../../../lib/routines/routine-draft";

function RoutineSpecialistField({
  id,
  selected,
  onChange,
}: {
  id: string;
  selected: string | null | undefined;
  onChange: (profileId: string | null) => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const profiles = useQuery(queries.specialistProfiles.list.queryOptions());
  if (profiles.isError)
    return (
      <Notice tone="error">
        <Trans>Could not load specialists</Trans>
      </Notice>
    );
  if (!profiles.data) return null;
  const options = routineSpecialistOptions(profiles.data, selected, {
    unassigned: t`None`,
    unavailable: t`Unavailable`,
  });
  return options.length ? (
    <Field>
      <FieldLabel htmlFor={id}>
        <Trans>Specialist</Trans>
      </FieldLabel>
      <OptionSelect
        id={id}
        value={selected ?? ""}
        options={options}
        onValueChange={(value) => onChange(value || null)}
      />
    </Field>
  ) : null;
}

/** How the routine runs and which specialist handles it. */
export function RoutineModelSettings({
  draft,
  onChange,
  fieldId,
  computerOffered = false,
}: {
  draft: RoutineDraftState;
  onChange: (next: RoutineDraftState) => void;
  fieldId: string;
  /** The viewer owns the routine and its bot and has a computer paired. */
  computerOffered?: boolean;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const credentials = useQuery(queries.models.credentials.queryOptions()).data ?? [];
  const catalog = useQuery(queries.models.list.queryOptions()).data ?? [];
  const assigned = Boolean(draft.specialistProfileId);
  const modelOptions = connectedModelOptions(credentials, catalog);
  const selectedModel = draft.modelKey ? parseModelOptionKey(draft.modelKey) : null;
  const selectedEntry = selectedModel
    ? catalog.find(
        (entry) => entry.provider === selectedModel.provider && entry.id === selectedModel.modelId,
      )
    : undefined;
  const selectedCredential = credentialForModel(
    credentials,
    selectedModel?.provider,
    selectedModel?.modelId,
  );
  const thinkingOptions = modelThinkingLevels(
    selectedCredential,
    selectedEntry,
    selectedModel?.modelId,
  ).filter((level) => level !== "off");
  const defaultThinkingLevel = modelDefaultThinkingLevel(
    selectedCredential,
    selectedModel?.modelId,
    thinkingOptions,
  );

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className="relative ml-auto text-muted-foreground"
            aria-label={t`Advanced`}
            title={t`Advanced`}
          />
        }
      >
        <SlidersHorizontal />
        {draft.modelKey || assigned || (!draft.watch && (draft.inChat || draft.useComputer)) ? (
          <span
            aria-hidden
            className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-muted-foreground"
          />
        ) : null}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 max-w-[calc(100vw-2rem)] p-4">
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={`${fieldId}-model`}>
              <Trans>Model</Trans>
            </FieldLabel>
            <OptionSelect
              id={`${fieldId}-model`}
              value={draft.modelKey}
              onValueChange={(modelKey) => onChange({ ...draft, modelKey, thinkingLevel: "" })}
              options={[
                { value: "", label: assigned ? t`Default` : t`Bot's model` },
                ...(draft.modelKey && !modelOptions.some((option) => option.key === draft.modelKey)
                  ? [{ value: draft.modelKey, label: selectedModel?.modelId ?? draft.modelKey }]
                  : []),
                ...modelOptions.map((option) => ({ value: option.key, label: option.label })),
              ]}
            />
          </Field>

          {thinkingOptions.length ? (
            <Field>
              <FieldLabel htmlFor={`${fieldId}-thinking`}>
                <Trans>Thinking</Trans>
              </FieldLabel>
              <OptionSelect
                id={`${fieldId}-thinking`}
                value={draft.thinkingLevel}
                onValueChange={(thinkingLevel) => onChange({ ...draft, thinkingLevel })}
                options={[
                  { value: "", label: t`Default (${thinkingLevelLabel(defaultThinkingLevel)})` },
                  ...thinkingOptions.map((level) => ({
                    value: level,
                    label: thinkingLevelLabel(level),
                  })),
                ]}
              />
            </Field>
          ) : null}

          {draft.canAssignSpecialist !== false && !draft.inChat && !draft.useComputer ? (
            <RoutineSpecialistField
              id={`${fieldId}-specialist`}
              selected={draft.specialistProfileId}
              onChange={(specialistProfileId) => onChange({ ...draft, specialistProfileId })}
            />
          ) : null}
          {draft.watch || assigned ? null : (
            <SwitchField
              label={t`Run in the chat`}
              checked={draft.inChat}
              // A run in the chat reads the whole conversation, so it never gets the computer.
              onCheckedChange={(inChat) =>
                onChange({ ...draft, inChat, useComputer: inChat ? false : draft.useComputer })
              }
            />
          )}

          {computerOffered &&
          !assigned &&
          !draft.watch &&
          !draft.inChat &&
          !routineDraftEventTriggered(draft) ? (
            <SwitchField
              label={t`Use my computer`}
              checked={draft.useComputer}
              onCheckedChange={(useComputer) => onChange({ ...draft, useComputer })}
            />
          ) : null}
        </FieldGroup>
      </PopoverContent>
    </Popover>
  );
}
