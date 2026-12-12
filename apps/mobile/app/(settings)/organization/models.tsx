import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { OrganizationModelConnectInput } from "@rakazo/contracts";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  OrganizationModelConnectInputSchema,
} from "@rakazo/contracts";
import { modelMark } from "@rakazo/core";
import { organizationProviderChoices } from "@rakazo/i18n/model-provider";
import { typeScale } from "@rakazo/ui-tokens";
import { useLocalSearchParams } from "expo-router";
import type { ReactNode } from "react";
import { useState } from "react";
import { Alert, ScrollView, StyleSheet, Text } from "react-native";
import { MenuView } from "../../../components/menus/menu-view";
import { AddRowMark, ModelTile } from "../../../components/models/model-row-marks";
import {
  SettingsGroup,
  SettingsInputRow,
  SettingsRow,
} from "../../../components/settings/settings-group";
import { LoadFailure } from "../../../components/ui/load-failure";
import { MenuPickerMenu } from "../../../components/ui/menu-picker";
import { EmptyState, ErrorState, SkeletonList } from "../../../components/ui/screen-state";
import { errorText } from "../../../lib/api/user-error";
import { mobileTokens } from "../../../lib/appearance/appearance";
import { shape } from "../../../lib/appearance/shape";
import { useSideInsets } from "../../../lib/layout/side-insets";
import { native, useResolvedAppearance, useThemedStyles } from "../../../lib/native/native";
import { useScreenHeader } from "../../../lib/navigation/screen-header";
import { rpcQuery, useSave } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import {
  settingsPageContent,
  useSettingsKeyboard,
} from "../../../lib/settings/settings-page-layout";
import { activeOrganization, useOrganizations } from "../../../lib/spaces/organizations";

type Draft = { label: string; modelId: string; apiKey: string; baseUrl: string };
const emptyDraft: Draft = { label: "", modelId: "", apiKey: "", baseUrl: "" };

type Change =
  | { kind: "remove"; id: string }
  | { kind: "create"; input: OrganizationModelConnectInput };

/** The organization's shared model keys, which its members can pick as a Space's main model. */
export default function OrganizationModelsScreen() {
  const { organizationId } = useLocalSearchParams<{ organizationId?: string }>();
  const organizations = useOrganizations();
  const organization = organizationId
    ? organizations.data?.organizations.find((entry) => entry.id === organizationId)
    : activeOrganization(organizations.data);
  const spaceId = organization?.defaultSpaceId;
  // Its reads and saves all go to the organization's default Space.
  if (spaceId) return <OrganizationModels key={spaceId} spaceId={spaceId} />;
  return (
    <Unavailable
      error={organizations.error}
      loading={!organizations.data}
      onRetry={() => void organizations.refetch()}
    />
  );
}

function Unavailable({
  error,
  loading,
  onRetry,
}: {
  error: Error | null;
  loading: boolean;
  onRetry: () => void;
}) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const sideInsets = useSideInsets();
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={[styles.screen, sideInsets]}
      contentContainerStyle={styles.content}
    >
      {error ? (
        <ErrorState message={errorText(error)} onRetry={onRetry} inline />
      ) : loading ? (
        <SkeletonList rows={3} />
      ) : (
        <ErrorState message={t`Organization not found`} inline />
      )}
    </ScrollView>
  );
}

function OrganizationModels({ spaceId }: { spaceId: string }) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const keyboard = useSettingsKeyboard();
  const sideInsets = useSideInsets();
  const read = rpcQuery("models/organizationConnections/available", undefined, spaceId);
  const query = useScreenQuery(read);
  const catalog = useScreenQuery(rpcQuery("models/list", undefined, spaceId));
  const view = query.data;
  const [adding, setAdding] = useState(false);
  const [provider, setProvider] = useState("");
  const [draft, setDraft] = useState(emptyDraft);
  const save = useSave({
    target: { scope: "space", spaceId },
    save: async (change: Change, send) => {
      if (change.kind === "remove")
        await send("models/organizationConnections/remove", { id: change.id });
      else await send("models/organizationConnections/create", change.input);
    },
    stale: [read.queryKey, rpcQuery("me", undefined, spaceId).queryKey],
    onSaved: (_, change) => {
      if (change.kind !== "create") return;
      setDraft(emptyDraft);
      setProvider("");
      setAdding(false);
    },
  });
  const providers = organizationProviderChoices(catalog.data ?? []);
  const compatible = provider === OPENAI_COMPATIBLE_PROVIDER_ID;
  const input = { ...draft, provider, baseUrl: compatible ? draft.baseUrl : undefined };
  const valid = Boolean(provider) && OrganizationModelConnectInputSchema.safeParse(input).success;
  useScreenHeader({
    action: adding
      ? {
          label: t`Add`,
          disabled: !valid,
          busy: save.pending,
          onPress: () => save.run({ kind: "create", input }),
        }
      : null,
  });
  const fields = [
    ...(compatible ? [{ key: "baseUrl" as const, label: t`Base URL` }] : []),
    { key: "modelId" as const, label: t`Model ID` },
    { key: "label" as const, label: t`Name` },
    { key: "apiKey" as const, label: t`API key` },
  ];
  const providerLabel = (id: string) => providers.find((entry) => entry.id === id)?.name;
  const providerName = providerLabel(provider) ?? t`Choose a provider`;
  const loadFailure =
    (query.error && !query.isFetching) || (catalog.error && !catalog.isFetching)
      ? (query.error ?? catalog.error)
      : null;
  const retryLoad = () => void Promise.all([query.refetch(), catalog.refetch()]);

  function confirmRemove(connection: { id: string; label: string }) {
    Alert.alert(
      t`Remove ${ph({ label: connection.label })} for everyone in the organization?`,
      undefined,
      [
        { text: t`Cancel`, style: "cancel" },
        {
          text: t`Remove`,
          style: "destructive",
          onPress: () => save.run({ kind: "remove", id: connection.id }),
        },
      ],
    );
  }

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      {...keyboard}
      style={[styles.screen, sideInsets]}
      contentContainerStyle={styles.content}
    >
      {loadFailure && !view ? (
        <ErrorState message={errorText(loadFailure)} onRetry={retryLoad} inline />
      ) : loadFailure ? (
        // The list is still on screen, so a failed refresh stays a line above it.
        <LoadFailure
          lastSyncedAt={query.error ? query.dataUpdatedAt : catalog.dataUpdatedAt}
          message={errorText(loadFailure)}
          onRetry={retryLoad}
        />
      ) : null}
      {!view && !loadFailure ? <SkeletonList rows={3} tile /> : null}
      {view && view.connections.length === 0 && !view.canManage ? (
        <EmptyState
          inline
          symbol={{ ios: "cpu", android: "hardware-chip-outline" }}
          title={t`No shared models`}
        />
      ) : null}
      {view ? (
        <SettingsGroup accessibilityLabel={t`Models`} leadingWidth={shape.tile.width}>
          {view.connections.map((connection) => (
            <ConnectionRow
              key={connection.id}
              title={connection.label}
              detail={providerLabel(connection.provider)}
              leading={<ModelTile mark={modelMark(connection)} />}
              removing={save.pending}
              onRemove={view.canManage ? () => confirmRemove(connection) : undefined}
            />
          ))}
          {adding || !view.canManage ? null : (
            <SettingsRow
              key="add"
              title={t`Add model`}
              leading={<AddRowMark />}
              disabled={save.pending || !catalog.data}
              accessibilityRole="button"
              onPress={() => {
                save.reset();
                setAdding(true);
              }}
            />
          )}
        </SettingsGroup>
      ) : null}
      {adding ? (
        <SettingsGroup accessibilityLabel={t`Add model`}>
          <MenuPickerMenu
            key="provider"
            label={t`Provider`}
            value={provider}
            choices={providers.map((entry) => ({ key: entry.id, label: entry.name }))}
            disabled={save.pending}
            onChange={setProvider}
          >
            <SettingsRow
              title={t`Provider`}
              value={providerName}
              accessible
              accessibilityLabel={t`Provider`}
              accessibilityValue={{ text: providerName }}
              leading={provider ? <ModelTile mark={modelMark({ provider })} /> : undefined}
              chevron="down"
              accessibilityRole="button"
            />
          </MenuPickerMenu>
          {fields.map(({ key, label }) => (
            <SettingsInputRow
              key={key}
              label={label}
              value={draft[key]}
              secureTextEntry={key === "apiKey"}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!save.pending}
              onChangeText={(value) => setDraft({ ...draft, [key]: value })}
            />
          ))}
        </SettingsGroup>
      ) : null}
      {save.error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {errorText(save.error, t`Could not save organization model`)}
        </Text>
      ) : null}
    </ScrollView>
  );
}

/**
 * One shared model. A manager removes it from its long-press menu. `leading` is a prop here so
 * the group lines its separator up with the row's text.
 */
function ConnectionRow({
  title,
  detail,
  leading,
  removing,
  onRemove,
}: {
  title: string;
  detail?: string;
  leading: ReactNode;
  removing: boolean;
  onRemove?: () => void;
}) {
  const { t } = useLingui();
  const appearance = useResolvedAppearance();
  const row = (
    <SettingsRow
      title={title}
      detail={detail}
      leading={leading}
      accessibilityActions={onRemove ? [{ name: "remove", label: t`Remove` }] : undefined}
      onAccessibilityAction={onRemove}
    />
  );
  if (!onRemove) return row;
  return (
    <MenuView
      shouldOpenOnLongPress
      colorScheme={appearance}
      actions={[
        {
          id: "remove",
          title: t`Remove`,
          image: "trash",
          attributes: { destructive: true, disabled: removing },
        },
      ]}
      onPressAction={onRemove}
    >
      {row}
    </MenuView>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { width: "100%", ...settingsPageContent },
    error: { color: tokens.destructive, ...typeScale.secondary, paddingHorizontal: 16 },
  });
}
