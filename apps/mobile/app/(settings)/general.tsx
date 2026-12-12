import { useLingui } from "@lingui/react/macro";
import type { AccountChatPreferencesPatch } from "@rakazo/contracts";
import { APP_LOCALE_LABELS } from "@rakazo/core";
import { appIconLabel } from "@rakazo/i18n/app-icon";
import { typeScale } from "@rakazo/ui-tokens";
import * as Notifications from "expo-notifications";
import { useFocusEffect, useIsFocused, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Alert, AppState, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { supportsComposerHardwareEnter } from "../../components/composer/composer-keyboard";
import { NativeSegmentedControl } from "../../components/native/native-segmented-control";
import {
  LEADING_COLUMN,
  LeadingWidthContext,
  ROW_GAP,
} from "../../components/settings/leading-width";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSwitch,
  useStackedSettings,
} from "../../components/settings/settings-group";
import { MenuPickerMenu } from "../../components/ui/menu-picker";
import { RowIcon } from "../../components/ui/row-accessories";
import { currentApiBase, selectedSpaceId } from "../../lib/api/api";
import type { MobileMe } from "../../lib/api/mobile-types";
import { useLiveStream } from "../../lib/api/roster-signals";
import { loadSessionToken } from "../../lib/api/session";
import { errorText } from "../../lib/api/user-error";
import { appIconRead } from "../../lib/appearance/app-icon";
import {
  getCachedAppearancePreference,
  setAppearancePreference,
} from "../../lib/appearance/appearance";
import { shape } from "../../lib/appearance/shape";
import {
  setComposerEnterToSendPreference,
  useComposerHardwareEnterPreference,
} from "../../lib/composer/composer-enter-to-send-preference";
import {
  getCachedComposerModelPicker,
  setComposerModelPicker,
  subscribeComposerModelPicker,
} from "../../lib/composer/composer-model-picker-preference";
import { useUiLocale } from "../../lib/i18n/i18n";
import { useSideInsets } from "../../lib/layout/side-insets";
import {
  getHapticsEnabled,
  loadHapticsPreference,
  setHapticsEnabled,
  subscribeHaptics,
} from "../../lib/native/haptics";
import { native, useThemedStyles } from "../../lib/native/native";
import type { NativeSegmentedControlProps } from "../../lib/native/native-controls";
import type { LiveNotificationSettings } from "../../lib/notifications/live-notifications";
import {
  canPostPromotedNotifications,
  DEFAULT_LIVE_NOTIFICATION_SETTINGS,
  getLiveNotificationSettings,
  hasLiveUpdateSettings,
  openLiveNotificationSettings,
  openPromotedNotificationSettings,
  setLiveNotificationSettings,
} from "../../lib/notifications/live-notifications";
import { registerPushToken } from "../../lib/notifications/push";
import {
  getCachedRemoteImagesEnabled,
  setRemoteImagesPreference,
  subscribeRemoteImages,
} from "../../lib/preferences/remote-images-preference";
import {
  getCachedResponseStreamingEnabled,
  setResponseStreamingPreference,
  subscribeResponseStreaming,
} from "../../lib/preferences/response-streaming";
import {
  setToolActivityPreference,
  useToolActivityPreference,
} from "../../lib/preferences/tool-activity";
import { accountRpcQuery, queryClient, useSave } from "../../lib/query/query";
import { createQueuedSave } from "../../lib/query/queued-save";
import { useScreenQuery } from "../../lib/query/screen-query";
import { ACCOUNT_SETTINGS } from "../../lib/query/settings-target";
import { createSettingsPageStyles } from "../../lib/settings/settings-page-styles";

let hapticsSaveVersion = 0;

/** Use a native menu when there is no room for every segment's label. */
function SegmentedRow<T extends string>({
  title,
  leading,
  ...control
}: Omit<NativeSegmentedControlProps<T>, "accessibilityLabel"> & {
  title: string;
  leading: ReactNode;
}) {
  const styles = useThemedStyles(createSegmentedRowStyles);
  const stacked = useStackedSettings();
  const leadingWidth = useContext(LeadingWidthContext);
  if (stacked) {
    const { options, value, disabled, onChange } = control;
    const current = options.find((option) => option.value === value)?.label;
    return (
      <MenuPickerMenu
        label={title}
        value={value ?? ""}
        disabled={disabled}
        choices={options.map(({ value: key, label }) => ({ key, label }))}
        onChange={(key) => {
          const selected = options.find((option) => option.value === key);
          if (selected && selected.value !== value) onChange(selected.value);
        }}
      >
        <View>
          <SettingsRow
            title={title}
            leading={leading}
            value={current}
            chevron="down"
            accessible
            accessibilityLabel={title}
            accessibilityValue={{ text: current }}
            accessibilityRole="button"
            accessibilityState={{ disabled }}
          />
        </View>
      </MenuPickerMenu>
    );
  }
  return (
    <View style={styles.row}>
      <View style={styles.heading}>
        <View style={[styles.leading, { minWidth: leadingWidth }]}>{leading}</View>
        <Text style={styles.title}>{title}</Text>
      </View>
      <NativeSegmentedControl accessibilityLabel={title} {...control} />
    </View>
  );
}

function createSegmentedRowStyles() {
  return StyleSheet.create({
    row: { ...shape.row, paddingVertical: 12, gap: 10, justifyContent: "center" },
    heading: { flexDirection: "row", alignItems: "center", gap: ROW_GAP },
    leading: { minWidth: LEADING_COLUMN, alignItems: "center", justifyContent: "center" },
    title: { color: native.label, flexShrink: 1, ...typeScale.body },
  });
}

export default function General() {
  const sideInsets = useSideInsets();
  const { t } = useLingui();
  const locale = useUiLocale();
  const router = useRouter();
  const styles = useThemedStyles(createSettingsPageStyles);
  const stacked = useStackedSettings();
  // Read on every visit, so a failed read retries when the page is shown again.
  const meRead = accountRpcQuery("me");
  const { data: me, isLoading: loadingAccount } = useScreenQuery(meRead);
  useLiveStream(useIsFocused());
  const botStyle = useSave({
    target: ACCOUNT_SETTINGS,
    save: async (botAvatarSet: NonNullable<MobileMe["botAvatarSet"]>, send) => {
      // The answer is the account as saved, so the picker keeps it if the read after it fails.
      queryClient.setQueryData(meRead.queryKey, await send("preferences/update", { botAvatarSet }));
    },
    stale: [meRead.queryKey],
    onFailed: () => Alert.alert(t`Couldn't update bot style`),
  });
  const chatSave = useSave({
    target: ACCOUNT_SETTINGS,
    save: async (chatPreferences: AccountChatPreferencesPatch, send) => {
      queryClient.setQueryData(
        meRead.queryKey,
        await send("preferences/update", { chatPreferences }),
      );
    },
    stale: [meRead.queryKey],
    onFailed: () => Alert.alert(t`Could not save`),
  });
  const { data: appIcon } = useScreenQuery(appIconRead);
  const appearance = getCachedAppearancePreference();
  const showToolActivity = useToolActivityPreference();
  const enterToSend = useComposerHardwareEnterPreference();
  const chatSaveDisabled = loadingAccount || chatSave.pending;
  const deviceStreamReplies = useSyncExternalStore(
    subscribeResponseStreaming,
    getCachedResponseStreamingEnabled,
    () => false,
  );
  const loadRemoteImages = useSyncExternalStore(
    subscribeRemoteImages,
    getCachedRemoteImagesEnabled,
    () => false,
  );
  const deviceModelPicker = useSyncExternalStore(
    subscribeComposerModelPicker,
    getCachedComposerModelPicker,
    () => false,
  );
  const hapticsEnabled = useSyncExternalStore(
    subscribeHaptics,
    getHapticsEnabled,
    getHapticsEnabled,
  );
  const [notifications, setNotifications] = useState<LiveNotificationSettings>(
    DEFAULT_LIVE_NOTIFICATION_SETTINGS,
  );
  const [notificationsReady, setNotificationsReady] = useState(Platform.OS !== "android");
  const notificationQueue = useRef<ReturnType<
    typeof createQueuedSave<LiveNotificationSettings>
  > | null>(null);
  const [notificationPermission, setNotificationPermission] = useState<string | null>(null);
  const [notificationError, setNotificationError] = useState<string | null>(null);

  function updateHaptics(value: boolean) {
    const version = ++hapticsSaveVersion;
    const isCurrent = () => version === hapticsSaveVersion && getHapticsEnabled() === value;
    void setHapticsEnabled(value).catch(() => {
      if (!isCurrent()) return;
      Alert.alert(t`Haptics`, t`Could not save`, [
        { text: t`Cancel`, style: "cancel" },
        {
          text: t`Retry`,
          onPress: () => {
            if (isCurrent()) updateHaptics(value);
          },
        },
      ]);
    });
  }

  useEffect(() => {
    if (Platform.OS === "android") {
      void getLiveNotificationSettings()
        .then(setNotifications)
        .catch(() => undefined)
        .finally(() => setNotificationsReady(true));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadHapticsPreference();
    }, []),
  );

  // Granting notifications in system settings leaves this screen mounted, so the
  // row would keep saying blocked until the app comes back to the foreground.
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android") return;
      let active = true;
      const read = () => {
        void Notifications.getPermissionsAsync()
          .then((permission) => {
            if (active) setNotificationPermission(permission.status);
          })
          .catch(() => undefined);
      };
      read();
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") read();
      });
      return () => {
        active = false;
        subscription.remove();
      };
    }, []),
  );

  function updateNotifications(next: LiveNotificationSettings) {
    notificationQueue.current ??= createQueuedSave(notifications, {
      onChange: setNotifications,
      equals: (a, b) =>
        a.liveConnection === b.liveConnection &&
        a.messages === b.messages &&
        a.scheduledTasks === b.scheduledTasks &&
        a.needsAttention === b.needsAttention,
      save: async (settings) => {
        await setLiveNotificationSettings(
          settings,
          currentApiBase(),
          await loadSessionToken(),
          selectedSpaceId() ?? "",
        );
      },
      onSaved: async (settings) => {
        if (settings.liveConnection && !(await canPostPromotedNotifications())) {
          await openPromotedNotificationSettings();
        }
        await registerPushToken({ askPermission: true });
      },
      onError: (cause) => setNotificationError(errorText(cause, t`Could not update notifications`)),
    });
    setNotificationError(null);
    notificationQueue.current.update(next);
  }

  const soundSwitch =
    me?.chatPreferences?.notificationSounds === undefined ? null : (
      <SettingsSwitch
        label={t`Alert sound`}
        accessibilityLabel={t`Sound for alerts that need attention`}
        leading={<RowIcon ios="speaker.wave.2" android="volume-high-outline" />}
        value={me.chatPreferences.notificationSounds}
        disabled={chatSaveDisabled}
        onChange={(notificationSounds) => chatSave.run({ notificationSounds })}
      />
    );

  function updateBotStyle(botAvatarSet: MobileMe["botAvatarSet"] | "") {
    if (me && botAvatarSet) botStyle.run(botAvatarSet);
  }

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={[styles.content, stacked && styles.compactContent]}
        contentInsetAdjustmentBehavior="automatic"
      >
        <SettingsGroup>
          <SegmentedRow
            title={t`Appearance`}
            leading={<RowIcon ios="circle.lefthalf.filled" android="contrast-outline" />}
            onChange={(value) => void setAppearancePreference(value)}
            options={[
              { value: "system", label: t`System` },
              { value: "light", label: t`Light` },
              { value: "dark", label: t`Dark` },
            ]}
            value={appearance}
          />
          {me ? (
            <SegmentedRow
              title={t`Bot style`}
              leading={<RowIcon ios="face.smiling" android="happy-outline" />}
              disabled={botStyle.pending}
              onChange={updateBotStyle}
              options={[
                { value: "organic", label: t`Original` },
                { value: "rakazo", label: t`Rakazo` },
              ]}
              value={(botStyle.pending ? botStyle.input : me.botAvatarSet) ?? ""}
            />
          ) : null}
        </SettingsGroup>

        <SettingsGroup>
          <SettingsRow
            accessibilityRole="button"
            accessibilityLabel={t`Language`}
            accessibilityValue={{ text: APP_LOCALE_LABELS[locale] }}
            chevron="right"
            leading={<RowIcon ios="globe" android="globe-outline" />}
            onPress={() => router.push("/language")}
            title={t`Language`}
            value={APP_LOCALE_LABELS[locale]}
          />
          {appIcon?.supported ? (
            <SettingsRow
              accessibilityRole="button"
              accessibilityLabel={t`App icon`}
              accessibilityValue={{ text: appIconLabel(appIcon.icon) }}
              chevron="right"
              leading={<RowIcon ios="app.badge" android="apps-outline" />}
              onPress={() => router.push("/app-icon")}
              title={t`App icon`}
              value={appIconLabel(appIcon.icon)}
            />
          ) : null}
          <SettingsSwitch
            label={t`Haptics`}
            leading={
              <RowIcon ios="iphone.radiowaves.left.and.right" android="phone-portrait-outline" />
            }
            value={hapticsEnabled}
            onChange={updateHaptics}
          />
        </SettingsGroup>

        {Platform.OS === "android" ? (
          <View>
            <SettingsGroup accessibilityLabel={t`Notifications`} label={t`Notifications`}>
              {notificationPermission === "denied" ? (
                <SettingsRow
                  accessibilityRole="button"
                  chevron="right"
                  detail={t`Blocked in Android settings`}
                  leading={<RowIcon ios="bell.slash" android="notifications-off-outline" />}
                  onPress={() => void openLiveNotificationSettings()}
                  title={t`Allow notifications`}
                />
              ) : null}
              <SettingsSwitch
                label={t`Live working status`}
                leading={<RowIcon ios="dot.radiowaves.left.and.right" android="pulse-outline" />}
                value={notifications.liveConnection}
                disabled={!notificationsReady}
                onChange={(liveConnection) =>
                  void updateNotifications({ ...notifications, liveConnection })
                }
              />
              <SettingsSwitch
                label={t`Agent messages`}
                leading={<RowIcon ios="bubble.left" android="chatbubble-outline" />}
                detail={t`Replies and completed work`}
                value={notifications.messages}
                disabled={!notificationsReady}
                onChange={(messages) => void updateNotifications({ ...notifications, messages })}
              />
              <SettingsSwitch
                label={t`Scheduled tasks`}
                leading={<RowIcon ios="clock" android="time-outline" />}
                value={notifications.scheduledTasks}
                disabled={!notificationsReady}
                onChange={(scheduledTasks) =>
                  void updateNotifications({ ...notifications, scheduledTasks })
                }
              />
              <SettingsSwitch
                label={t`Needs attention`}
                leading={<RowIcon ios="exclamationmark.bubble" android="alert-circle-outline" />}
                detail={t`Questions, approvals, takeover`}
                value={notifications.needsAttention}
                disabled={!notificationsReady}
                onChange={(needsAttention) =>
                  void updateNotifications({ ...notifications, needsAttention })
                }
              />
              {soundSwitch}
              {hasLiveUpdateSettings() ? (
                <SettingsRow
                  accessibilityRole="button"
                  chevron="right"
                  leading={<RowIcon ios="bolt" android="flash-outline" />}
                  onPress={() => void openPromotedNotificationSettings()}
                  title={t`Live update settings`}
                />
              ) : null}
              <SettingsRow
                accessibilityRole="button"
                chevron="right"
                leading={<RowIcon ios="bell" android="notifications-outline" />}
                onPress={() => void openLiveNotificationSettings()}
                title={t`Notification settings`}
              />
            </SettingsGroup>
            {notificationError ? <Text style={styles.error}>{notificationError}</Text> : null}
          </View>
        ) : soundSwitch ? (
          <SettingsGroup accessibilityLabel={t`Notifications`} label={t`Notifications`}>
            {soundSwitch}
          </SettingsGroup>
        ) : null}

        <SettingsGroup label={t`Chat`}>
          <SettingsSwitch
            label={t`Stream replies`}
            leading={<RowIcon ios="text.append" android="reader-outline" />}
            value={me?.chatPreferences?.streamReplies ?? deviceStreamReplies}
            disabled={chatSaveDisabled}
            onChange={(checked) => {
              if (me?.chatPreferences) chatSave.run({ streamReplies: checked });
              else void setResponseStreamingPreference(checked ? "on" : "off");
            }}
          />
          <SettingsSwitch
            label={t`Show tool activity`}
            leading={<RowIcon ios="wrench" android="build-outline" />}
            value={showToolActivity}
            onChange={(checked) => void setToolActivityPreference(checked)}
          />
          <SettingsSwitch
            label={t`Model picker in chat`}
            leading={<RowIcon ios="cpu" android="hardware-chip-outline" />}
            value={me?.chatPreferences?.composerModelPicker ?? deviceModelPicker}
            disabled={chatSaveDisabled}
            onChange={(checked) => {
              if (me?.chatPreferences) chatSave.run({ composerModelPicker: checked });
              else void setComposerModelPicker(checked);
            }}
          />
          {supportsComposerHardwareEnter ? (
            <SettingsSwitch
              label={t`Send with Enter`}
              detail={t`Hardware keyboard`}
              leading={<RowIcon ios="keyboard" android="keypad-outline" />}
              value={enterToSend}
              onChange={(checked) => void setComposerEnterToSendPreference(checked)}
            />
          ) : null}
          <SettingsSwitch
            label={t`Load web images automatically`}
            leading={<RowIcon ios="photo" android="image-outline" />}
            value={loadRemoteImages}
            onChange={(checked) => void setRemoteImagesPreference(checked ? "on" : "off")}
          />
        </SettingsGroup>

        <SettingsGroup>
          <SettingsRow
            accessibilityRole="button"
            chevron="right"
            leading={<RowIcon ios="hand.raised" android="hand-left-outline" />}
            onPress={() => router.push("/ai-data-sharing")}
            title={t`AI data sharing`}
          />
        </SettingsGroup>
      </ScrollView>
    </SafeAreaView>
  );
}
