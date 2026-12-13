import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { McpSourcePreset } from "@rakazo/contracts";
import { McpRemoteEndpointSchema } from "@rakazo/contracts";
import type { ConnectionOwnerChoice } from "@rakazo/core";
import { Text, View } from "react-native";
import { iconSize } from "../../lib/appearance/shape";
import { native, useResolvedAppearance, useThemedStyles } from "../../lib/native/native";
import { headerMenuActions } from "../../lib/navigation/header-menu";
import type { ScreenHeaderMenuProps } from "../../lib/navigation/screen-header";
import { openExternalUrl } from "../../lib/platform/open-url";
import { MenuView } from "../menus/menu-view";
import { NativeActionButton } from "../native/native-action-button";
import { NativeSymbol } from "../native/native-symbol";
import { FormField } from "../settings/form-field";
import { SettingsGroup } from "../settings/settings-group";
import { MenuPicker } from "../ui/menu-picker";
import { BackPill } from "./back-pill";
import { ConnectionOwnerPicker } from "./connection-owner-picker";
import { createIntegrationsStyles } from "./integrations-styles";

export type SourceAuth = "none" | "bearer" | "header" | "oauth";
export type SourceKind = "mcp" | "api" | "graphql";
export type SourceOwner = ConnectionOwnerChoice;
export type AddCustomOption = {
  id: string;
  label: string;
  kind: "github" | SourceKind;
  preset?: McpSourcePreset;
};

export function AddCustomMenu({ label, items, onSelect }: ScreenHeaderMenuProps) {
  const styles = useThemedStyles(createIntegrationsStyles);
  const scheme = useResolvedAppearance();
  return (
    <MenuView
      colorScheme={scheme}
      title={label}
      actions={headerMenuActions(items)}
      onPressAction={({ nativeEvent }) => onSelect(nativeEvent.event)}
    >
      {/* A plain view: on Android the menu opens from its own Pressable, which a
          nested Pressable would take the touch from. */}
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        style={styles.addCustom}
      >
        <NativeSymbol ios="plus" android="add" size={iconSize.circle} color={native.label} />
      </View>
    </MenuView>
  );
}

/** Adding a plugin from GitHub or a custom MCP, OpenAPI, or GraphQL source. */
export function AddCustomForm({
  adding,
  gitUrl,
  setGitUrl,
  onPreviewGit,
  sourceError,
  sourceKind,
  sourcePreset,
  name,
  setName,
  url,
  setUrl,
  sourceAuth,
  setSourceAuth,
  authHeader,
  setAuthHeader,
  credential,
  setCredential,
  organizationName,
  owner,
  setOwner,
  busy,
  onAdd,
  onClose,
}: {
  adding: "github" | "source";
  gitUrl: string;
  setGitUrl: (next: string) => void;
  onPreviewGit: () => void;
  sourceError: string | null;
  sourceKind: SourceKind | null;
  sourcePreset: McpSourcePreset | null;
  name: string;
  setName: (next: string) => void;
  url: string;
  setUrl: (next: string) => void;
  sourceAuth: SourceAuth;
  setSourceAuth: (next: SourceAuth) => void;
  authHeader: string;
  setAuthHeader: (next: string) => void;
  credential: string;
  setCredential: (next: string) => void;
  /** Set when the member may add this server for their organization too. */
  organizationName: string | null;
  owner: SourceOwner;
  setOwner: (next: SourceOwner) => void;
  busy: boolean;
  onAdd: () => void;
  onClose: () => void;
}) {
  const styles = useThemedStyles(createIntegrationsStyles);
  const { t } = useLingui();
  const invalidMcpUrl =
    sourceKind === "mcp" && !McpRemoteEndpointSchema.safeParse(url.trim()).success;
  return (
    <View style={styles.detail}>
      <BackPill onPress={onClose} />
      {adding === "github" ? (
        <View testID="plugin-git-import" style={styles.stack}>
          <FormField
            value={gitUrl}
            onChangeText={setGitUrl}
            label={t`Plugin GitHub URL`}
            placeholder="https://github.com/owner/plugin"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            maxLength={2048}
          />
          <NativeActionButton disabled={!gitUrl.trim()} label={t`Preview`} onPress={onPreviewGit} />
        </View>
      ) : null}
      {sourceError ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {sourceError}
        </Text>
      ) : null}
      {adding === "source" && sourceKind ? (
        <View style={styles.stack}>
          <Text accessibilityRole="header" style={styles.formTitle}>
            {sourcePreset
              ? t`Connect ${ph({ name: sourcePreset.name })}`
              : sourceKind === "mcp"
                ? t`Remote MCP server`
                : sourceKind === "graphql"
                  ? t`GraphQL endpoint`
                  : t`OpenAPI JSON`}
          </Text>
          {!sourcePreset?.featured ? (
            <FormField value={name} onChangeText={setName} label={t`Display name`} />
          ) : null}
          {!sourcePreset?.url ? (
            <FormField
              label={t`Server URL`}
              value={url}
              onChangeText={setUrl}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={
                sourcePreset?.urlPlaceholder ??
                (sourceKind === "mcp"
                  ? t`https://example.com/mcp`
                  : sourceKind === "graphql"
                    ? t`https://example.com/graphql`
                    : t`https://example.com/openapi.json`)
              }
            />
          ) : null}
          {invalidMcpUrl && url ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {t`Enter a valid server URL.`}
            </Text>
          ) : null}
          {organizationName || !sourcePreset ? (
            <SettingsGroup>
              {organizationName ? (
                <ConnectionOwnerPicker
                  key="owner"
                  organizationName={organizationName}
                  value={owner}
                  onChange={setOwner}
                />
              ) : null}
              {!sourcePreset ? (
                <MenuPicker
                  key="auth"
                  label={t`Authentication`}
                  value={sourceAuth}
                  choices={[
                    { key: "none", label: t`No auth` },
                    { key: "bearer", label: t`Bearer` },
                    { key: "header", label: t`API key` },
                    ...(sourceKind === "mcp" ? [{ key: "oauth", label: t`OAuth` }] : []),
                  ]}
                  onChange={(key) => setSourceAuth(key as SourceAuth)}
                />
              ) : null}
            </SettingsGroup>
          ) : null}
          {sourceAuth === "header" ? (
            <FormField
              value={authHeader}
              onChangeText={setAuthHeader}
              autoCapitalize="none"
              autoCorrect={false}
              label={t`API key header name`}
              placeholder="x-api-key"
            />
          ) : null}
          {sourceAuth === "bearer" || sourceAuth === "header" ? (
            <FormField
              value={credential}
              onChangeText={setCredential}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              label={
                sourcePreset?.credentialHelpUrl
                  ? t`Personal access token`
                  : sourceAuth === "header"
                    ? t`API key`
                    : t`Bearer token`
              }
            />
          ) : null}
          {sourcePreset?.credentialHelpUrl ? (
            <NativeActionButton
              fill={false}
              label={t`Create a personal access token`}
              prominence="quiet"
              variant="text"
              style={styles.centered}
              onPress={() => {
                const helpUrl = sourcePreset.credentialHelpUrl;
                if (helpUrl) void openExternalUrl(helpUrl);
              }}
            />
          ) : null}
          <View style={styles.formActions}>
            <NativeActionButton
              busy={busy}
              disabled={invalidMcpUrl}
              label={
                sourcePreset?.featured && sourceAuth === "oauth"
                  ? t`Save and sign in`
                  : t`Verify and add`
              }
              onPress={onAdd}
            />
            <NativeActionButton
              label={t`Cancel`}
              onPress={onClose}
              prominence="quiet"
              style={styles.centered}
            />
          </View>
        </View>
      ) : null}
    </View>
  );
}
