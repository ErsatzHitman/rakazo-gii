import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { useQuery } from "@tanstack/react-query";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SettingsGroup, SettingsRow } from "../../components/settings/settings-group";
import {
  EmptyState,
  ErrorState,
  Reveal,
  SkeletonList,
  useLoadedLate,
} from "../../components/ui/screen-state";
import { errorText } from "../../lib/api/user-error";
import { mobileTokens } from "../../lib/appearance/appearance";
import { formatActivityRelativeTime } from "../../lib/i18n/relative-time";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../lib/native/native";
import { queryClient, rpcQuery } from "../../lib/query/query";

/** The notes every bot in this space shares. A bot's own notes live in its chat settings. */
export default function MemoryScreen() {
  const router = useRouter();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const { t } = useLingui();
  const read = rpcQuery("memory/list", { scope: "user" });
  // A refetch replaces one still running, so a slow earlier read cannot bring back a deleted note.
  const { data: notes, error: failure, refetch } = useQuery(read, queryClient);
  const error = failure ? errorText(failure, t`Could not load memory`) : null;
  const loadedLate = useLoadedLate(Boolean(notes));
  const [refreshing, setRefreshing] = useState(false);

  // Bots write memory as they run, and a note may have changed in its editor.
  useFocusEffect(
    useCallback(() => {
      void refetch();
    }, [refetch]),
  );

  async function refresh() {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        {!notes && !error ? <SkeletonList rows={4} detail /> : null}
        {notes?.length === 0 ? (
          <EmptyState
            symbol={{ ios: "doc.text", android: "document-text-outline" }}
            title={t`Nothing remembered yet`}
          />
        ) : null}
        {notes?.length ? (
          <Reveal when={loadedLate}>
            <SettingsGroup>
              {notes.map((note) => (
                <SettingsRow
                  key={note.id}
                  accessibilityRole="button"
                  chevron="right"
                  onPress={() => router.push({ pathname: "/memory-note", params: { id: note.id } })}
                  title={note.path}
                  detail={formatActivityRelativeTime(note.updatedAt)}
                />
              ))}
            </SettingsGroup>
          </Reveal>
        ) : null}
        {error && notes ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
        {error && !notes ? (
          <ErrorState
            message={error}
            // Back to the placeholder rows while it reads again.
            onRetry={() => void queryClient.resetQueries({ queryKey: read.queryKey })}
            inline
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 40, gap: 24 },
    error: { ...typeScale.secondary, color: mobileTokens().destructive, paddingHorizontal: 4 },
  });
}
