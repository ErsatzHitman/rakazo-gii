import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { AiDataUse, AiRecipient } from "@rakazo/contracts";
import { AI_PRIVACY_URL } from "@rakazo/contracts";
import { writeSaved } from "@rakazo/core/query";
import { useIsFocused } from "expo-router";
import { useEffect } from "react";
import { Alert, ScrollView, StyleSheet } from "react-native";
import { NativeSymbol } from "../../components/native/native-symbol";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSwitch,
  useStackedSettings,
} from "../../components/settings/settings-group";
import { RowIcon } from "../../components/ui/row-accessories";
import { EmptyState, ErrorState, SkeletonList } from "../../components/ui/screen-state";
import { errorText } from "../../lib/api/user-error";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../lib/native/native";
import { openExternalUrl } from "../../lib/platform/open-url";
import { queryClient, rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { aiDataDisclosure, promptAiConsent } from "../../lib/settings/ai-consent";
import {
  aiDataSharingPlaceholder,
  aiPrivacyLinks,
  groupAiRecipients,
} from "../../lib/settings/ai-data-sharing";

export default function AiDataSharing() {
  const sideInsets = useSideInsets();
  const { t } = useLingui();
  const statusRead = rpcQuery("aiConsent/status");
  // Read on every visit: a consent prompt elsewhere, or another device, can change it meanwhile.
  const { data, error: loadError, refetch } = useScreenQuery(statusRead);
  const status = data ?? null;
  const placeholder = aiDataSharingPlaceholder(status, Boolean(loadError));
  const groupLabels: Record<AiDataUse, string> = {
    model: t`AI models`,
    voice: t`Voice`,
    live: t`Live voice calls`,
    memory: t`Memory`,
  };
  const styles = useThemedStyles(createStyles);
  const stacked = useStackedSettings();
  // A read can fail while another screen covers this one; its alert waits for the return.
  const focused = useIsFocused();
  useEffect(() => {
    if (!loadError || !focused) return;
    Alert.alert(t`AI data sharing`, errorText(loadError, t`Could not load permissions.`), [
      { text: t`Cancel`, style: "cancel" },
      { text: t`Retry`, onPress: () => void refetch() },
    ]);
  }, [loadError, focused, refetch, t]);

  const change = useSave({
    save: async (ask: { recipient: AiRecipient; allowed: boolean } | "withdraw", send) => {
      if (!status) return;
      const saved =
        ask === "withdraw"
          ? await send("aiConsent/revoke", { key: null })
          : !ask.allowed
            ? await send("aiConsent/revoke", { key: ask.recipient.key })
            : (await promptAiConsent(ask.recipient))
              ? await send("aiConsent/allow", {
                  scope: status.scope,
                  version: status.version,
                  keys: [ask.recipient.key],
                })
              : null;
      // A read that started before the change never puts back what it replaced.
      if (saved) await writeSaved(queryClient, statusRead.queryKey, () => saved);
    },
    onFailed: (cause) =>
      Alert.alert(t`AI data sharing`, errorText(cause, t`Could not load permissions.`)),
  });
  const pending = change.pending;
  const opensOutside = (
    <NativeSymbol
      ios="arrow.up.right"
      android="open-outline"
      size={16}
      color={native.tertiaryLabel}
    />
  );

  function requestWithdrawal() {
    Alert.alert(
      t`Withdraw all permissions?`,
      t`New mobile actions won't send data to these services. Runs already in progress and routines keep going until you stop them.`,
      [
        { text: t`Cancel`, style: "cancel" },
        { text: t`Withdraw`, style: "destructive", onPress: () => change.run("withdraw") },
      ],
    );
  }

  return (
    <ScrollView
      style={[styles.screen, sideInsets]}
      contentContainerStyle={[styles.container, stacked && styles.compactContainer]}
      contentInsetAdjustmentBehavior="automatic"
    >
      {placeholder === "loading" && <SkeletonList rows={3} />}
      {placeholder === "failed" && (
        <ErrorState
          message={t`Could not load permissions.`}
          onRetry={() => void refetch()}
          inline
        />
      )}
      {placeholder === "empty" && (
        <EmptyState
          symbol={{ ios: "sparkles", android: "sparkles-outline" }}
          title={t`No AI services configured.`}
          inline
          style={{ paddingVertical: 24 }}
        />
      )}
      {status && (
        <>
          {groupAiRecipients(status.recipients).map(({ use, recipients }) => (
            <SettingsGroup key={use} label={groupLabels[use]} footer={aiDataDisclosure(use)}>
              {recipients.map((recipient) => (
                <SettingsSwitch
                  key={recipient.key}
                  label={recipient.name}
                  detail={recipient.detail}
                  accessibilityLabel={t`Allow ${ph({ name: recipient.name })} on mobile`}
                  disabled={pending}
                  onChange={(allowed) => change.run({ recipient, allowed })}
                  value={recipient.allowed}
                />
              ))}
            </SettingsGroup>
          ))}
          <SettingsGroup label={t`Privacy policies`}>
            {aiPrivacyLinks(status.recipients).map(({ name, url }) => (
              <SettingsRow
                key={JSON.stringify([name, url])}
                title={name}
                accessibilityRole="link"
                leading={<RowIcon ios="doc.text" android="document-text-outline" />}
                trailing={opensOutside}
                onPress={() => void openExternalUrl(url)}
              />
            ))}
            <SettingsRow
              title={t`Rakazo`}
              accessibilityRole="link"
              leading={<RowIcon ios="doc.text" android="document-text-outline" />}
              trailing={opensOutside}
              onPress={() => void openExternalUrl(status.privacyUrl ?? AI_PRIVACY_URL)}
            />
          </SettingsGroup>
          {status.recipients.length > 0 && (
            <SettingsGroup>
              <SettingsRow
                accessibilityRole="button"
                destructive
                dimmed={pending}
                disabled={pending}
                leading={
                  <RowIcon
                    destructive
                    ios="xmark.shield"
                    android={{ material: "shield-off-outline" }}
                  />
                }
                onPress={requestWithdrawal}
                title={t`Withdraw all permissions`}
              />
            </SettingsGroup>
          )}
        </>
      )}
    </ScrollView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    container: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32, gap: 28 },
    compactContainer: { paddingHorizontal: 8 },
  });
}
