import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { writeSaved } from "@rakazo/core/query";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Alert, Linking, ScrollView, StyleSheet } from "react-native";
import {
  SettingsGroup,
  SettingsRow,
  useStackedSettings,
} from "../../components/settings/settings-group";
import { RowIcon } from "../../components/ui/row-accessories";
import { ErrorState, SkeletonList } from "../../components/ui/screen-state";
import { errorText } from "../../lib/api/user-error";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../lib/native/native";
import { openExternalUrl } from "../../lib/platform/open-url";
import { accountRpcQuery, formRead, queryClient, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { ACCOUNT_SETTINGS } from "../../lib/query/settings-target";
import { settingsPageContent } from "../../lib/settings/settings-page-layout";

/** How often an open sign-in asks whether the provider finished it. */
export const WALLET_POLL_MS = 3_000;

/** Connects the wallet the user's bots spend from. */
export default function WalletSettings() {
  const { t } = useLingui();
  const sideInsets = useSideInsets();
  const stacked = useStackedSettings();
  const styles = useThemedStyles(createStyles);
  // Connect, cancel and disconnect are offered from the status on screen, so each visit reads it
  // afresh. Returning from the provider's page reads again, which also finishes the sign-in.
  const statusRead = formRead(accountRpcQuery("paymentWallet/status"));
  const meQuery = useScreenQuery(formRead(accountRpcQuery("me")));
  const statusQuery = useScreenQuery(statusRead);
  const me = meQuery.data;
  const provider = me?.paymentWalletProvider ?? null;
  // A copy an earlier visit left is not what an action may be offered from.
  const status = (statusQuery.isFetchedAfterMount && statusQuery.data) || null;
  const readError = meQuery.error ?? statusQuery.error;
  const loaded = Boolean(me && status);
  // A failed read stays on screen while its retry is in flight, until that one answers.
  const [loadFailure, setLoadFailure] = useState<Error | null>(null);
  useEffect(() => {
    if (readError) setLoadFailure(readError);
    else if (loaded) setLoadFailure(null);
  }, [readError, loaded]);
  const { refetch: readMe } = meQuery;
  const { refetch: readStatus } = statusQuery;
  const reload = () => {
    void readMe();
    void readStatus();
  };

  // Each read of an open sign-in advances it; stops once it settles or the screen closes.
  const connecting = status?.status === "connecting";
  useFocusEffect(
    useCallback(() => {
      if (!connecting) return;
      const timer = setInterval(() => void readStatus({ cancelRefetch: false }), WALLET_POLL_MS);
      return () => clearInterval(timer);
    }, [connecting, readStatus]),
  );

  const change = useSave({
    target: ACCOUNT_SETTINGS,
    save: async (action: "connect" | "disconnect", send) => {
      const next = await send(`paymentWallet/${action}`, undefined);
      // A read that started before the change never puts back what it replaced.
      await writeSaved(queryClient, statusRead.queryKey, () => next);
      if (next.status === "connecting") await Linking.openURL(next.verificationUrl);
    },
    onFailed: (err) => Alert.alert(errorText(err, t`Could not update wallet`)),
  });
  const pending = change.pending;
  const disconnect = () => change.run("disconnect");

  return (
    <ScrollView
      style={[styles.screen, sideInsets]}
      contentContainerStyle={[styles.content, stacked && styles.compactContent]}
      contentInsetAdjustmentBehavior="automatic"
    >
      {loaded ? null : loadFailure ? (
        <ErrorState
          message={errorText(loadFailure, t`Could not load wallet`)}
          onRetry={reload}
          inline
        />
      ) : (
        <SkeletonList rows={2} />
      )}
      {provider && status ? (
        <>
          <SettingsGroup>
            {status.status === "disconnected" ? (
              <SettingsRow
                accessibilityRole="button"
                chevron="right"
                disabled={pending}
                leading={<RowIcon ios="wallet.pass" android="wallet-outline" />}
                onPress={() => change.run("connect")}
                title={t`Connect ${ph({ name: provider.name })}`}
              />
            ) : (
              <SettingsRow
                leading={<RowIcon ios="wallet.pass" android="wallet-outline" />}
                title={provider.name}
                value={status.status === "connecting" ? status.userCode : t`Connected`}
                valueEmphasis={status.status === "connecting"}
                valueTone={status.status === "connecting" ? undefined : "success"}
              />
            )}
            {status.status === "connecting" ? (
              <SettingsRow
                accessibilityRole="link"
                accessibilityLabel={t`Open ${ph({ name: provider.name })}`}
                chevron="right"
                disabled={pending}
                leading={<RowIcon ios="arrow.up.right.square" android="open-outline" />}
                onPress={() => void openExternalUrl(status.verificationUrl)}
                title={t`Open`}
              />
            ) : null}
          </SettingsGroup>
          {status.status === "connecting" ? (
            <SettingsGroup>
              <SettingsRow
                accessibilityRole="button"
                disabled={pending}
                leading={<RowIcon ios="xmark.circle" android="close-circle-outline" />}
                onPress={disconnect}
                title={t`Cancel`}
              />
            </SettingsGroup>
          ) : null}
          {status.status === "connected" ? (
            <SettingsGroup>
              <SettingsRow
                accessibilityRole="button"
                accessibilityLabel={t`Disconnect ${ph({ name: provider.name })}`}
                disabled={pending}
                leading={
                  <RowIcon ios="powerplug" android={{ material: "power-plug-off-outline" }} />
                }
                onPress={() =>
                  Alert.alert(t`Disconnect ${ph({ name: provider.name })}?`, undefined, [
                    { text: t`Cancel`, style: "cancel" },
                    { text: t`Disconnect`, style: "destructive", onPress: disconnect },
                  ])
                }
                title={t`Disconnect`}
              />
            </SettingsGroup>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: settingsPageContent,
    compactContent: { paddingHorizontal: 12 },
  });
}
