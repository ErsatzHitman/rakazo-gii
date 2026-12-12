import { useLingui } from "@lingui/react/macro";
import type { CloudComputers, ComputerSize, UserDeviceSummary } from "@rakazo/contracts";
import {
  applySavedCloudComputerSize,
  ComputerSizeSchema,
  computerSizeChoice,
} from "@rakazo/contracts";
import { writeSaved } from "@rakazo/core/query";
import { computerName, computerSizeLabel } from "@rakazo/i18n/computer-usage";
import { typeScale } from "@rakazo/ui-tokens";
import { useState } from "react";
import { Alert, ScrollView, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { MenuView } from "../../components/menus/menu-view";
import { SettingsGroup, SettingsRow } from "../../components/settings/settings-group";
import { InkRefreshControl } from "../../components/ui/ink-refresh-control";
import { RowIcon } from "../../components/ui/row-accessories";
import { EmptyState, ErrorState, SkeletonList } from "../../components/ui/screen-state";
import { listUserDevices, removeUserDevice } from "../../lib/account/user-devices";
import { errorText } from "../../lib/api/user-error";
import { mobileTokens } from "../../lib/appearance/appearance";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../lib/native/native";
import { accountQuery, queryClient, rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { ACCOUNT_SETTINGS } from "../../lib/query/settings-target";
import { settingsPageContent } from "../../lib/settings/settings-page-layout";

type CloudComputer = CloudComputers["computers"][number];

export default function ComputersSettings() {
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const { t } = useLingui();
  const devicesRead = accountQuery("userDevices", listUserDevices);
  const devicesQuery = useScreenQuery(devicesRead);
  const cloudRead = rpcQuery("cloudComputers/list");
  const cloudQuery = useScreenQuery(cloudRead);
  const cloud = cloudQuery.data;
  const [refreshing, setRefreshing] = useState(false);
  const [resized, setResized] = useState<string | null>(null);

  // Paired devices are not an rpc, so this save writes through their own route.
  const removal = useSave({
    target: ACCOUNT_SETTINGS,
    stale: [devicesRead.queryKey],
    save: async (device: UserDeviceSummary) => {
      await removeUserDevice(device.deviceId);
      // Gone even if the read that follows fails.
      queryClient.setQueryData(devicesRead.queryKey, (listed) =>
        listed?.filter((kept) => kept.deviceId !== device.deviceId),
      );
    },
  });
  const resize = useSave({
    stale: [cloudRead.queryKey],
    save: async ({ computerId, size }: { computerId: string; size: ComputerSize }, send) => {
      const saved = await send("cloudComputers/setSize", { computerId, size });
      await writeSaved(queryClient, cloudRead.queryKey, (listed) =>
        applySavedCloudComputerSize(listed, computerId, size),
      );
      return saved;
    },
    onSaved: (_saved, { computerId }) => setResized(computerId),
    onFailed: () => Alert.alert(t`Could not change computer size`),
  });

  // A removal in flight already reads as gone.
  const devices = devicesQuery.data?.filter(
    (device) => !(removal.pending && removal.input?.deviceId === device.deviceId),
  );
  const loadFailure = devicesQuery.error ?? cloudQuery.error;
  const loadError = loadFailure ? errorText(loadFailure, t`Could not load`) : null;
  const removeError = removal.error ? errorText(removal.error, t`Could not remove`) : null;
  const cloudComputers = cloud?.computers ?? [];
  const loading = (!devices || cloud === undefined) && !loadError && !removeError;
  const isEmpty = !loading && devices?.length === 0 && cloudComputers.length === 0 && !loadError;

  async function refresh() {
    setRefreshing(true);
    removal.reset();
    await Promise.all([devicesQuery.refetch(), cloudQuery.refetch()]);
    setRefreshing(false);
  }

  function confirmRemove(device: UserDeviceSummary) {
    if (removal.pending) return;
    Alert.alert(
      t`Remove ${device.name}?`,
      t`This computer will stop running bots for your account`,
      [
        { text: t`Cancel`, style: "cancel" },
        { text: t`Remove`, style: "destructive", onPress: () => removal.run(device) },
      ],
    );
  }

  function chooseSize(computer: CloudComputer, size: ComputerSize) {
    if (!cloud) return;
    const choice = computerSizeChoice(size, computer, cloud.available);
    if (choice !== "save") return;
    setResized(null);
    resize.run({ computerId: computer.id, size });
  }

  function cloudRow(computer: CloudComputer) {
    const pendingSize =
      resize.pending && resize.input?.computerId === computer.id ? resize.input.size : null;
    const size = pendingSize ?? computer.size;
    const row = (
      <SettingsRow
        key={computer.id}
        title={computerName(computer)}
        accessibilityLabel={cloud?.canManage ? computerName(computer) : undefined}
        accessibilityRole={cloud?.canManage ? "button" : undefined}
        accessibilityState={{ disabled: resize.pending }}
        accessibilityValue={{ text: computerSizeLabel(size) }}
        value={computerSizeLabel(size)}
        leading={<RowIcon ios="cloud" android="cloud-outline" />}
        detail={resized === computer.id ? t`Applies on its next start.` : undefined}
        chevron={cloud?.canManage ? "down" : undefined}
        disabled={resize.pending}
      />
    );
    if (!cloud?.canManage) return row;
    return (
      <MenuView
        key={computer.id}
        actions={cloud.available.map((option) => ({
          id: option,
          image: "desktopcomputer",
          title: computerSizeLabel(option),
          state: option === size ? ("on" as const) : ("off" as const),
          attributes: { disabled: resize.pending },
        }))}
        onPressAction={({ nativeEvent }) => {
          const chosen = ComputerSizeSchema.safeParse(nativeEvent.event);
          if (chosen.success) chooseSize(computer, chosen.data);
        }}
      >
        {row}
      </MenuView>
    );
  }

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={[styles.content, isEmpty && styles.contentFill]}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={
          <InkRefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />
        }
      >
        {cloudComputers.length ? (
          <SettingsGroup label={t`Cloud computers`}>{cloudComputers.map(cloudRow)}</SettingsGroup>
        ) : null}
        {loading ? <SkeletonList rows={3} leading /> : null}
        {isEmpty ? (
          <EmptyState
            symbol={{ ios: "laptopcomputer", android: "laptop-outline" }}
            title={t`No paired computers`}
            style={styles.emptyState}
          />
        ) : null}
        {!loading && devices?.length ? (
          <SettingsGroup label={cloudComputers.length ? t`Your devices` : undefined}>
            {devices.map((device) => {
              const status = device.connected ? t`Connected` : t`Offline`;
              return (
                <SettingsRow
                  key={device.deviceId}
                  accessibilityRole="button"
                  accessibilityLabel={t`Remove ${device.name}, ${status}`}
                  disabled={removal.pending}
                  onPress={() => confirmRemove(device)}
                  title={device.name}
                  value={status}
                  leading={<RowIcon ios="laptopcomputer" android="laptop-outline" />}
                />
              );
            })}
          </SettingsGroup>
        ) : null}
        {removeError ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {removeError}
          </Text>
        ) : null}
        {loadError ? (
          <ErrorState
            message={loadError}
            onRetry={() => void Promise.all([devicesQuery.refetch(), cloudQuery.refetch()])}
            inline
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: settingsPageContent,
    contentFill: { flexGrow: 1 },
    // Centres in the scroll area that is left, a little above the middle.
    emptyState: { flex: 1, minHeight: 0, paddingBottom: 72 },
    error: { ...typeScale.secondary, color: tokens.destructive, paddingHorizontal: 16 },
  });
}
