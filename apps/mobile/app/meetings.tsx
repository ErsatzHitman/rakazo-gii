import { useLingui } from "@lingui/react/macro";
import { canLeaveMeeting } from "@rakazo/contracts";
import { showCalendarStatusRetry } from "@rakazo/core";
import { meetingPlatformLabel, meetingStatusLabel, meetingTime } from "@rakazo/i18n/meeting";
import { typeScale } from "@rakazo/ui-tokens";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useContext, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { NativeActionButton } from "../components/native/native-action-button";
import {
  SettingsGroup,
  SettingsInputRow,
  SettingsRow,
} from "../components/settings/settings-group";
import { RowIcon, RowTile } from "../components/ui/row-accessories";
import { EmptyState, ErrorState, SkeletonList } from "../components/ui/screen-state";
import { useSpaceChanges } from "../lib/api/roster-signals";
import { errorText } from "../lib/api/user-error";
import { mobileTokens } from "../lib/appearance/appearance";
import { shape } from "../lib/appearance/shape";
import { CallKeyboardContext } from "../lib/calls/call-keyboard-context";
import { useDateLocale } from "../lib/i18n/i18n";
import { useSideInsets } from "../lib/layout/side-insets";
import { native, useThemedStyles } from "../lib/native/native";
import { useScreenHeader } from "../lib/navigation/screen-header";
import { rpcQuery, useSave } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";

export default function MeetingsScreen() {
  const { t } = useLingui();
  const dateLocale = useDateLocale();
  const router = useRouter();
  const { botId = "" } = useLocalSearchParams<{ botId?: string }>();
  const [url, setUrl] = useState("");
  const sideInsets = useSideInsets();
  const rootAvoidsKeyboard = useContext(CallKeyboardContext);
  const styles = useThemedStyles(createStyles);
  const read = rpcQuery("meetings/list", { botId });
  const list = useScreenQuery(read, { enabled: Boolean(botId) });
  const calendar = useScreenQuery(rpcQuery("meetingCalendar/status", { botId }), {
    enabled: Boolean(botId && list.data?.enabled),
  });
  const calendarStatusRetry = list.data?.enabled && showCalendarStatusRetry(calendar);
  const focused = useIsFocused();
  useSpaceChanges(
    "meetings",
    () => list.refetch({ cancelRefetch: false }),
    focused && Boolean(botId),
  );

  const join = useSave({
    save: (url: string, send) => send("meetings/join", { botId, url, shareTranscript: true }),
    stale: [read.queryKey],
    onSaved: () => setUrl(""),
  });
  const leave = useSave({
    save: (id: string, send) => send("meetings/leave", { id }),
    stale: [read.queryKey],
  });
  const busy = join.pending || leave.pending;
  const error = join.error ?? leave.error ?? list.error;
  const errorMessage = error ? errorText(error, t`Could not update meetings`) : "";
  useScreenHeader({ title: t`Meetings` });

  const joinCard = list.data?.enabled ? (
    <SettingsGroup footer={t`Get permission to record and share the transcript with this Space.`}>
      <SettingsInputRow
        key="link"
        accessibilityLabel={t`Meeting link`}
        placeholder={t`Meeting link`}
        placeholderTextColor={native.secondaryLabel}
        keyboardType="url"
        autoCorrect={false}
        autoCapitalize="none"
        editable={!busy}
        value={url}
        onChangeText={(value) => {
          join.reset();
          setUrl(value);
        }}
      />
      <View key="join" style={styles.joinAction}>
        <NativeActionButton
          label={t`Join meeting`}
          busy={join.pending}
          disabled={busy || !url.trim()}
          onPress={() => join.run(url.trim())}
        />
      </View>
    </SettingsGroup>
  ) : null;

  return (
    <ScrollView
      style={[styles.screen, sideInsets]}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets={!rootAvoidsKeyboard}
    >
      {!list.data && list.isFetching ? (
        <SkeletonList rows={3} tile detail accessibilityLabel={t`Loading meetings…`} />
      ) : list.data?.enabled === false || !botId ? (
        <EmptyState
          symbol={{ ios: "video", android: "videocam-outline" }}
          title={t`Meeting joins are unavailable.`}
        />
      ) : null}
      {list.error && !list.data ? (
        <ErrorState
          inline
          message={errorMessage}
          onRetry={() => void list.refetch({ cancelRefetch: false })}
        />
      ) : errorMessage ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {errorMessage}
        </Text>
      ) : null}
      {joinCard}
      {list.data?.meetings.length ? (
        <SettingsGroup accessibilityLabel={t`Recent meetings`} leadingWidth={shape.tile.width}>
          {list.data.meetings.map((meeting) => {
            const canRead = meeting.transcriptAvailable;
            const canLeave = canLeaveMeeting(meeting.status);
            const time =
              canRead || !canLeave ? meetingTime(meeting.createdAt, dateLocale) : undefined;
            const status = canRead
              ? undefined
              : (meeting.error ?? meetingStatusLabel(meeting.status));
            return (
              <SettingsRow
                key={meeting.id}
                leading={
                  <RowTile
                    symbol={
                      canRead
                        ? { ios: "text.quote", android: "document-text-outline" }
                        : { ios: "video", android: "videocam-outline" }
                    }
                  />
                }
                title={meetingPlatformLabel(meeting.platform)}
                detail={time ?? status}
                value={time ? status : undefined}
                chevron={canRead ? "right" : undefined}
                accessibilityRole={canRead ? "button" : undefined}
                accessibilityHint={canRead ? t`View transcript` : undefined}
                onPress={
                  canRead
                    ? () =>
                        router.push({
                          pathname: "/meeting-transcript",
                          params: { id: meeting.id, botId },
                        })
                    : undefined
                }
                trailing={
                  canLeave ? (
                    <NativeActionButton
                      label={t`Leave meeting`}
                      prominence="secondary"
                      size="compact"
                      disabled={busy}
                      onPress={() => leave.run(meeting.id)}
                    />
                  ) : undefined
                }
              />
            );
          })}
        </SettingsGroup>
      ) : null}
      {list.data?.enabled && calendar.data?.available ? (
        <SettingsGroup>
          <SettingsRow
            title={t`Auto-join`}
            leading={<RowIcon ios="calendar" android="calendar-outline" />}
            chevron="right"
            onPress={() => router.push({ pathname: "/meeting-calendar", params: { botId } })}
          />
        </SettingsGroup>
      ) : calendarStatusRetry ? (
        <SettingsGroup label={t`Auto-join`}>
          <SettingsRow
            title={t`Could not load calendar`}
            value={t`Try again`}
            disabled={calendar.isFetching}
            onPress={() => void calendar.refetch()}
          />
        </SettingsGroup>
      ) : null}
    </ScrollView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32, gap: 24 },
    // The link field and the button that joins it read as one step, inside one card.
    joinAction: { paddingHorizontal: 12, paddingVertical: 12 },
    error: { color: mobileTokens().destructive, ...typeScale.secondary, paddingHorizontal: 16 },
  });
}
