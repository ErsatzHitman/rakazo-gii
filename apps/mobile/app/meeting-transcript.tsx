import { useLingui } from "@lingui/react/macro";
import { transcriptTime } from "@rakazo/i18n/meeting";
import { typeScale } from "@rakazo/ui-tokens";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { Alert, FlatList, StyleSheet, Text, View } from "react-native";
import { SettingsGroup, SettingsRow } from "../components/settings/settings-group";
import { RowIcon } from "../components/ui/row-accessories";
import { ErrorState, LoadingState } from "../components/ui/screen-state";
import { useSpaceChanges } from "../lib/api/roster-signals";
import { errorText } from "../lib/api/user-error";
import { mobileTokens } from "../lib/appearance/appearance";
import { useSideInsets } from "../lib/layout/side-insets";
import { native, useThemedStyles } from "../lib/native/native";
import { useScreenHeader } from "../lib/navigation/screen-header";
import { formRead, queryClient, rpcQuery, useSave } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";

export default function MeetingTranscriptScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const { botId = "", id = "" } = useLocalSearchParams<{ botId?: string; id?: string }>();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const read = formRead(rpcQuery("meetings/transcript", { id }));
  const list = rpcQuery("meetings/list", { botId });
  const transcript = useScreenQuery(read, { enabled: Boolean(id) });
  const focused = useIsFocused();
  useSpaceChanges(
    "meetings",
    () => transcript.refetch({ cancelRefetch: false }),
    focused && Boolean(id),
  );

  const sharing = useSave({
    save: (_, send) => send("meetings/shareTranscript", { id }),
    stale: [read.queryKey],
  });
  const removal = useSave({
    save: (_, send) => send("meetings/deleteTranscript", { id }),
    stale: [list.queryKey],
    onSaved: () => {
      queryClient.removeQueries({ queryKey: read.queryKey });
      router.back();
    },
    closesScreen: true,
  });
  const turns = transcript.error ? undefined : transcript.data?.turns;
  const loading = !turns && transcript.isFetching;
  const confirmDelete = () =>
    Alert.alert(t`Delete this transcript?`, t`The transcript will be removed from Rakazo.`, [
      { text: t`Cancel`, style: "cancel" },
      { text: t`Delete transcript`, style: "destructive", onPress: () => removal.run() },
    ]);
  useScreenHeader({
    title: t`Transcript`,
    action: turns
      ? {
          label: t`Delete`,
          icon: { ios: "trash", android: "trash-outline" },
          prominence: "destructive",
          onPress: confirmDelete,
          busy: removal.pending,
          disabled: sharing.pending,
        }
      : null,
  });
  return (
    <FlatList
      style={[styles.screen, sideInsets]}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      data={turns}
      keyExtractor={(turn, index) => `${turn.startMs}:${index}`}
      renderItem={({ item }) => (
        <View style={styles.turn}>
          <View style={styles.byline}>
            <Text style={styles.speaker}>{item.speaker}</Text>
            <Text style={styles.time}>{transcriptTime(item.startMs)}</Text>
          </View>
          <Text selectable style={styles.body}>
            {item.text}
          </Text>
        </View>
      )}
      ListHeaderComponent={
        // Nothing to say leaves no header, so the first turn starts at the top of the page.
        loading || transcript.error || removal.error ? (
          <View style={styles.actions}>
            {loading ? (
              <View
                accessible
                accessibilityLabel={t`Loading transcript…`}
                accessibilityRole="progressbar"
              >
                <LoadingState inline />
              </View>
            ) : null}
            {transcript.error ? (
              <ErrorState
                inline
                message={errorText(transcript.error, t`Could not open the transcript`)}
                onRetry={() => void transcript.refetch({ cancelRefetch: false })}
              />
            ) : removal.error ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {errorText(removal.error, t`Could not delete transcript`)}
              </Text>
            ) : null}
          </View>
        ) : undefined
      }
      ListFooterComponent={
        transcript.data?.artifactAvailable === false ? (
          <View style={styles.footer}>
            <SettingsGroup>
              <SettingsRow
                leading={<RowIcon ios="square.and.arrow.up" android="share-outline" />}
                title={t`Share transcript with Space`}
                disabled={sharing.pending || removal.pending}
                onPress={() => sharing.run()}
              />
            </SettingsGroup>
            {sharing.error ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {errorText(sharing.error, t`Could not share transcript`)}
              </Text>
            ) : null}
          </View>
        ) : undefined
      }
    />
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 40, gap: 24 },
    // A turn reads as prose on the canvas: who spoke and when as a caption, then what they said.
    turn: { gap: 6 },
    actions: { gap: 10 },
    byline: {
      flexDirection: "row",
      alignItems: "baseline",
      flexWrap: "wrap",
      columnGap: 10,
      rowGap: 2,
    },
    speaker: { flexShrink: 1, color: native.label, ...typeScale.secondary, fontWeight: "600" },
    time: { color: native.secondaryLabel, ...typeScale.caption, fontVariant: ["tabular-nums"] },
    body: { color: native.label, ...typeScale.body },
    footer: { gap: 10, paddingTop: 8 },
    error: { color: mobileTokens().destructive, ...typeScale.secondary, paddingHorizontal: 16 },
  });
}
