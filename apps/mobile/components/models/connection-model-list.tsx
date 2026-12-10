import { useLingui } from "@lingui/react/macro";
import { useListSearch } from "@rakazo/chat-ui/hooks";
import type { ConnectionModel } from "@rakazo/core";
import { modelMark } from "@rakazo/core";
import { useEffect } from "react";
import { AccessibilityInfo } from "react-native";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { ListSearchInput } from "../ui/list-search-input";
import { ModelTile } from "./model-row-marks";

/** Every model a connection runs; each opens its own settings. */
export function ConnectionModelList({
  models,
  provider,
  onOpen,
}: {
  models: ConnectionModel[];
  /** The connection's provider, whose mark stands in for models that name no maker. */
  provider?: string;
  onOpen: (modelId: string) => void;
}) {
  const { t } = useLingui();
  const search = useListSearch(models, {
    text: (model) => `${model.label} ${model.id}`,
    id: (model) => model.id,
  });
  const noMatches = models.length > 0 && search.visible.length === 0;
  const noMatchesMessage = t`No matching models`;
  // The search field keeps focus, so tell screen readers once when the results run out.
  useEffect(() => {
    if (noMatches) AccessibilityInfo.announceForAccessibility(noMatchesMessage);
  }, [noMatches, noMatchesMessage]);
  if (models.length === 0) return null;
  return (
    <>
      {search.showSearch ? (
        <ListSearchInput query={search.query} setQuery={search.setQuery} />
      ) : null}
      <SettingsGroup accessibilityLabel={t`Models`} label={t`Models`}>
        {search.visible.map((model) => (
          <SettingsRow
            key={model.id}
            accessibilityRole="button"
            title={model.label}
            leading={
              <ModelTile
                mark={modelMark({ provider, modelId: model.id, modelLabel: model.label })}
              />
            }
            chevron="right"
            onPress={() => onOpen(model.id)}
          />
        ))}
        {noMatches ? <SettingsRow title={noMatchesMessage} dimmed /> : null}
      </SettingsGroup>
    </>
  );
}
