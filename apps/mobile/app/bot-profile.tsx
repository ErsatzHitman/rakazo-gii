import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { displayName, isRunWorking } from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, View } from "react-native";
import { BotAvatar } from "../components/bots/bot-avatar";
import { useBotEmail, useBotEmailRows } from "../components/bots/bot-email";
import { BotHalo } from "../components/bots/bot-halo";
import { MorningBriefingGroup } from "../components/bots/morning-briefing";
import { glassHeaderOptions } from "../components/native/glass-title";
import { NativeActionButton } from "../components/native/native-action-button";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSwitch,
  useStackedSettings,
} from "../components/settings/settings-group";
import { RowIcon } from "../components/ui/row-accessories";
import { Reveal, useLoadedLate } from "../components/ui/screen-state";
import { errorText } from "../lib/api/user-error";
import { mobileTokens } from "../lib/appearance/appearance";
import { useNotifyOnFinish } from "../lib/bots/bot-setting";
import { useSideInsets } from "../lib/layout/side-insets";
import { native, useThemedStyles } from "../lib/native/native";
import { rpcQuery } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";
import { useBotRoutines } from "../lib/routines/routine-store";

/** The avatar at the top of the profile, staged on its halo. */
const AVATAR_SIZE = 104;

/** Keyed by the bot, so a switch saving for one bot never takes a tap meant for another. */
export default function BotProfile() {
  const { botId } = useLocalSearchParams<{ botId?: string }>();
  return <BotProfileScreen key={botId} />;
}

function BotProfileScreen() {
  const sideInsets = useSideInsets();
  const { t } = useLingui();
  const router = useRouter();
  const styles = useThemedStyles(createStyles);
  const stacked = useStackedSettings();
  const { botId = "", name: nameParam } = useLocalSearchParams<{ botId?: string; name?: string }>();
  // Read on focus too, so edits made in Chat settings or a routine show on return.
  const bot = useScreenQuery(rpcQuery("bots/get", { botId }), { enabled: Boolean(botId) }).data;
  const avatarLate = useLoadedLate(Boolean(bot));
  const computerRead = useScreenQuery(rpcQuery("computer/status", { botId }), {
    enabled: Boolean(botId),
  });
  // A stale Running or Asleep is worse than no state, so only this visit's answer shows.
  const computer =
    computerRead.isFetchedAfterMount && !computerRead.isError ? computerRead.data : null;
  const name = displayName(bot?.name ?? nameParam, t`Bot`);
  // Under the name: what the bot is doing while it works, otherwise what it is for.
  const status = bot
    ? isRunWorking(bot.status)
      ? t`Working`
      : (bot.description ?? "").trim()
    : "";
  const { routines } = useBotRoutines(botId);
  // The chat list's Silence notifications saves the same setting.
  const notify = useNotifyOnFinish(botId, bot?.notifyOnFinish ?? true, (error) =>
    Alert.alert(t`Could not update notifications`, errorText(error, t`Try again.`)),
  );

  return (
    <ScrollView
      style={[styles.screen, sideInsets]}
      contentContainerStyle={[styles.content, stacked && styles.compactContent]}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Stack.Screen
        options={{
          ...glassHeaderOptions(name),
          // The hero names the page; the bar keeps the title only for the back menu.
          headerTitle: "",
        }}
      />
      <View style={styles.hero}>
        <BotHalo color={bot?.color} size={AVATAR_SIZE}>
          {bot ? (
            <Reveal when={avatarLate}>
              <BotAvatar
                color={bot.color}
                avatarSet={bot.avatarSet}
                identity={bot.id}
                size={AVATAR_SIZE}
                status={bot.status}
              />
            </Reveal>
          ) : (
            <View style={styles.avatarSpace} />
          )}
        </BotHalo>
        <View style={styles.identity}>
          <Text accessibilityRole="header" style={styles.name}>
            {name}
          </Text>
          {status ? (
            <Text numberOfLines={2} style={styles.status}>
              {status}
            </Text>
          ) : null}
        </View>
        <NativeActionButton
          label={t`Edit`}
          prominence="secondary"
          size="bar"
          style={styles.edit}
          onPress={() => router.push({ pathname: "/bot-settings", params: { botId } })}
        />
      </View>
      <SettingsGroup>
        <SettingsRow
          key="computer"
          accessibilityRole="button"
          chevron="right"
          title={t`Computer`}
          leading={<RowIcon ios="desktopcomputer" android="desktop-outline" />}
          value={
            computer?.state === "running"
              ? t`Running`
              : computer?.state === "suspended"
                ? t`Asleep`
                : undefined
          }
          onPress={() => router.push({ pathname: "/computer", params: { botId, name } })}
        />
        <SettingsRow
          key="routines"
          accessibilityRole="button"
          chevron="right"
          title={t`Routines`}
          leading={<RowIcon ios="clock" android="time-outline" />}
          // Counts the routines that are switched on; nothing until the first read lands.
          value={
            routines
              ? t`${ph({ count: routines.filter((routine) => routine.active).length })} on`
              : undefined
          }
          onPress={() => router.push({ pathname: "/routines", params: { botId, name } })}
        />
        <SettingsRow
          key="pages"
          accessibilityRole="button"
          chevron="right"
          title={t`Pages`}
          leading={<RowIcon ios="doc.richtext" android="document-text-outline" />}
          onPress={() => router.push({ pathname: "/pages", params: { botId } })}
        />
        <SettingsRow
          key="artifacts"
          accessibilityRole="button"
          chevron="right"
          title={t`Artifacts`}
          leading={<RowIcon ios="folder" android="folder-outline" />}
          onPress={() => router.push({ pathname: "/artifacts", params: { botId } })}
        />
        {bot?.meetingsEnabled ? (
          <SettingsRow
            key="meetings"
            accessibilityRole="button"
            chevron="right"
            title={t`Meetings`}
            leading={<RowIcon ios="video" android="videocam-outline" />}
            onPress={() => router.push({ pathname: "/meetings", params: { botId } })}
          />
        ) : null}
      </SettingsGroup>
      <MorningBriefingGroup botId={botId} />
      <BotEmailGroup botId={botId} botName={name} />
      {bot ? (
        <SettingsGroup footer={t`Get notified when this Bot finishes or needs input`}>
          <SettingsSwitch
            key="notifications"
            label={t`Notifications`}
            leading={<RowIcon ios="bell" android="notifications-outline" />}
            value={notify.value}
            onChange={notify.set}
          />
        </SettingsGroup>
      ) : null}
    </ScrollView>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: { flexGrow: 1, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 40, gap: 24 },
    compactContent: { paddingHorizontal: 8 },
    hero: { alignItems: "center", paddingBottom: 4 },
    avatarSpace: { width: AVATAR_SIZE, height: AVATAR_SIZE },
    // The halo's outer disc fades out under the name, so the name sits into it a little.
    identity: { alignItems: "center", gap: 4, marginTop: -8, paddingHorizontal: 24 },
    name: { ...typeScale.title, color: tokens.foreground, textAlign: "center" },
    status: {
      ...typeScale.secondary,
      color: native.secondaryLabel,
      textAlign: "center",
      maxWidth: 320,
    },
    edit: { alignSelf: "center", marginTop: 16 },
  });
}

/** The bot's address; on a server that receives email, offered until claimed. */
function BotEmailGroup({ botId, botName }: { botId: string; botName: string }) {
  const { t } = useLingui();
  const email = useBotEmail(botId);
  const rows = useBotEmailRows({ botId, botName, email });
  const [claiming, setClaiming] = useState(false);
  if (!email.address) return null;
  return (
    <SettingsGroup label={t`Email`}>
      {email.address.address || claiming
        ? rows
        : [
            <SettingsRow
              key="offer"
              accessibilityRole="button"
              title={t`Get an email address`}
              leading={<RowIcon ios="envelope" android="mail-outline" />}
              onPress={() => setClaiming(true)}
            />,
          ]}
    </SettingsGroup>
  );
}
