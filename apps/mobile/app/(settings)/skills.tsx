import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { CapabilityInstall } from "@rakazo/contracts";
import { pluginSite } from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CatalogGroup, CatalogRow } from "../../components/integrations/catalog-group";
import { LOGO_SIZE } from "../../components/integrations/integrations-styles";
import { PluginIcon } from "../../components/integrations/plugin-icon";
import { NativeActionButton } from "../../components/native/native-action-button";
import { NativeSymbol } from "../../components/native/native-symbol";
import { SettingsLabel } from "../../components/settings/settings-group";
import { ListSearchInput } from "../../components/ui/list-search-input";
import type { RowSymbol } from "../../components/ui/row-accessories";
import { Chevron, RowTile } from "../../components/ui/row-accessories";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  SkeletonList,
} from "../../components/ui/screen-state";
import { fieldFocusRing, iconSize, shape } from "../../lib/appearance/shape";
import type { PluginParams } from "../../lib/integrations/plugin-marketplace";
import {
  gitImportParams,
  installedPluginParams,
  pluginParams,
  pluginSkillCount,
  skillPacks,
} from "../../lib/integrations/plugin-marketplace";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../lib/native/native";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { rpcQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";

/** Skills share one document mark, so they never read as apps. */
const SKILL_SYMBOL: RowSymbol = { ios: "doc.text", android: "document-text-outline" };

/** Your skills in this space, the skills plugins added, and skill packs to browse. */
export default function SkillsScreen() {
  const router = useRouter();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const { t } = useLingui();
  const skills = useScreenQuery(rpcQuery("agentSkills/list"));
  const catalog = useScreenQuery(rpcQuery("marketplace/catalog", { query: "" }));
  const capabilities = useScreenQuery(rpcQuery("capabilities/list"));
  const [query, setQuery] = useState("");
  const [importing, setImporting] = useState(false);
  const [gitUrl, setGitUrl] = useState("");
  const [urlFocused, setUrlFocused] = useState(false);

  // Plugin skills are listed by their plugin, not one by one.
  const ownSkills = (skills.data ?? []).filter((skill) => skill.source !== "plugin");
  const entries = catalog.data?.entries ?? [];
  const installs = (capabilities.data ?? []).filter((row) => row.kind === "plugin");
  const browseFailed = catalog.isError || capabilities.isError;
  const partial = browseFailed || Boolean(catalog.data?.unavailableRegistries.length);
  const state =
    !(browseFailed || (catalog.data && capabilities.data)) ||
    (partial && (catalog.isFetching || capabilities.isFetching))
      ? "loading"
      : partial
        ? "partial"
        : "ready";

  useScreenHeader({
    action: {
      label: t`From GitHub`,
      icon: importing
        ? { ios: "xmark", android: "close-outline" }
        : { ios: "arrow.down.circle", android: "download-outline" },
      prominence: "secondary",
      onPress: () => {
        if (importing) setGitUrl("");
        setImporting(!importing);
      },
    },
  });

  const installed = new Set(installs.map((row) => row.source));
  const packs = skillPacks(entries, query);
  const skillSets = installs.filter((install) => pluginSkillCount(install) > 0);
  const openSkills = (params: PluginParams) =>
    router.push({ pathname: "/plugin", params: { ...params, skillsOnly: "1" } });
  const organizationTrailing = (
    <View style={styles.trailingRow}>
      <Text style={styles.added}>{t`Organization`}</Text>
      <Chevron />
    </View>
  );
  function setParams(install: CapabilityInstall): PluginParams {
    return installedPluginParams(install, entries);
  }

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
      >
        {importing ? (
          <View testID="plugin-git-import" style={styles.importForm}>
            <TextInput
              value={gitUrl}
              onChangeText={setGitUrl}
              accessibilityLabel={t`Plugin GitHub URL`}
              placeholder="https://github.com/owner/plugin"
              placeholderTextColor={native.tertiaryLabel}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              keyboardType="url"
              maxLength={2048}
              onFocus={() => setUrlFocused(true)}
              onBlur={() => setUrlFocused(false)}
              style={[styles.input, urlFocused ? styles.inputFocused : styles.inputIdle]}
            />
            <NativeActionButton
              disabled={!gitUrl.trim()}
              label={t`Preview`}
              onPress={() => openSkills(gitImportParams(gitUrl))}
            />
          </View>
        ) : null}
        <View testID="your-skills" style={styles.section}>
          <SettingsLabel>{t`Your skills`}</SettingsLabel>
          {skills.data ? null : skills.isFetching ? (
            <SkeletonList rows={3} leading detail />
          ) : skills.error ? (
            <ErrorState
              message={t`Could not load your skills`}
              onRetry={() => void skills.refetch()}
              inline
              style={styles.sectionState}
            />
          ) : null}
          <CatalogGroup>
            <CatalogRow
              key="new"
              onPress={() => router.push("/skill")}
              leading={
                <View style={styles.newTile}>
                  <NativeSymbol
                    ios="plus"
                    android="add"
                    color={native.label}
                    size={iconSize.row}
                    weight="regular"
                  />
                </View>
              }
              title={t`New skill`}
            />
            {ownSkills.map((skill) => (
              <CatalogRow
                key={skill.id}
                testID="own-skill"
                accessibilityLabel={skill.name}
                onPress={() => router.push({ pathname: "/skill", params: { id: skill.id } })}
                leading={<RowTile symbol={SKILL_SYMBOL} />}
                title={skill.name}
                detail={skill.description}
                detailLines={2}
                trailing={skill.organization ? organizationTrailing : <Chevron />}
              />
            ))}
          </CatalogGroup>
        </View>
        <CatalogGroup testID="plugin-skill-sets" label={t`Plugins`}>
          {skillSets.map((install) => {
            const params = setParams(install);
            const count = pluginSkillCount(install);
            return (
              <CatalogRow
                key={install.id}
                testID="plugin-skill-set"
                accessibilityLabel={params.name}
                onPress={() => openSkills(params)}
                leading={
                  <PluginIcon
                    logo={params.logo}
                    name={params.name}
                    site={params.site}
                    size={LOGO_SIZE}
                  />
                }
                title={params.name}
                detail={t`${plural(count, { one: "# skill", other: "# skills" })}`}
                trailing={install.organization ? organizationTrailing : <Chevron />}
              />
            );
          })}
        </CatalogGroup>
        <View style={[styles.section, styles.browse]}>
          <SettingsLabel>{t`Browse`}</SettingsLabel>
          <ListSearchInput query={query} setQuery={setQuery} />
          {state === "partial" ? (
            <View style={styles.partial}>
              <Text style={[styles.secondary, styles.grow]}>
                {t`Some plugins could not be loaded.`}
              </Text>
              <NativeActionButton
                fill={false}
                label={t`Retry`}
                onPress={() => {
                  void catalog.refetch();
                  void capabilities.refetch();
                }}
                prominence="secondary"
                size="compact"
              />
            </View>
          ) : null}
          {state !== "loading" ? null : packs.length ? (
            // Reading again with packs already listed: placeholder rows would sit among them.
            <LoadingState inline style={styles.sectionState} />
          ) : (
            <SkeletonList rows={3} leading detail />
          )}
          <View testID="skill-packs">
            <CatalogGroup>
              {packs.map((entry) => (
                <CatalogRow
                  key={entry.id}
                  accessibilityLabel={entry.displayName}
                  onPress={() => openSkills(pluginParams(entry))}
                  leading={
                    <PluginIcon
                      logo={entry.logo}
                      name={entry.displayName}
                      site={pluginSite(entry)}
                      size={LOGO_SIZE}
                    />
                  }
                  title={entry.displayName}
                  detail={entry.description}
                  detailLines={2}
                  trailing={
                    installed.has(entry.installedSource) ? (
                      <Text style={styles.added}>{t`Added`}</Text>
                    ) : (
                      <Chevron />
                    )
                  }
                />
              ))}
            </CatalogGroup>
          </View>
          {state === "ready" && query.trim() && packs.length === 0 ? (
            <EmptyState
              inline
              symbol={{ ios: "magnifyingglass", android: "search-outline" }}
              title={t`No matches`}
              style={styles.sectionState}
            />
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 40, gap: 28 },
    importForm: { gap: 12 },
    /** A label and the card under it. */
    section: { gap: 8 },
    // A state between a label and the rows under it takes less room than one alone on a screen.
    sectionState: { paddingVertical: 12 },
    /** The search pill and the packs under it read as one unit. */
    browse: { gap: 12 },
    input: {
      ...shape.field,
      backgroundColor: native.groupedCell,
      color: native.label,
      paddingHorizontal: 16,
      fontSize: typeScale.body.fontSize,
    },
    // Both states carry the ring's width so focusing does not move the field.
    inputIdle: { borderWidth: fieldFocusRing, borderColor: "transparent" },
    inputFocused: { borderWidth: fieldFocusRing, borderColor: native.label },
    /** Muted like the skills' tiles, so the plus alone marks the create row. */
    newTile: {
      ...shape.tile,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: native.fillPressed,
    },
    trailingRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    added: {
      ...typeScale.label,
      color: native.secondaryLabel,
      backgroundColor: native.fillPressed,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 4,
      overflow: "hidden",
    },
    partial: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16 },
    grow: { flex: 1, minWidth: 0 },
    secondary: { color: native.secondaryLabel, ...typeScale.secondary },
  });
}
