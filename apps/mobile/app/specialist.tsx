import { useLingui } from "@lingui/react/macro";
import { ChatMarkdown } from "@rakazo/chat-ui/native";
import { errorCode } from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import { useLocalSearchParams } from "expo-router";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SpecialistState } from "../components/specialists/specialist-row";
import { SpecialistTranscript } from "../components/specialists/specialist-transcript";
import { LoadFailure } from "../components/ui/load-failure";
import { EmptyState, ErrorState, LoadingState } from "../components/ui/screen-state";
import { errorText } from "../lib/api/user-error";
import { mobileTokens } from "../lib/appearance/appearance";
import { shape } from "../lib/appearance/shape";
import { useSideInsets } from "../lib/layout/side-insets";
import { native, useResolvedAppearance, useThemedStyles } from "../lib/native/native";
import { useScreenHeader } from "../lib/navigation/screen-header";
import { specialistIsActive } from "../lib/specialists/specialists";
import { useSpecialist } from "../lib/specialists/use-specialist";

/** One specialist: its task, what it is doing or its report, and its own conversation. */
export default function SpecialistScreen() {
  const { t } = useLingui();
  const { runId, cardMessageId } = useLocalSearchParams<{
    runId?: string;
    cardMessageId?: string;
  }>();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const colorScheme = useResolvedAppearance();
  const palette = mobileTokens();
  const {
    detail,
    list,
    stop,
    runId: resolvedRunId,
    missing,
  } = useSpecialist({ runId, cardMessageId });
  const specialist = detail.data;
  const active = specialist ? specialistIsActive(specialist.status) : false;
  useScreenHeader({
    title: specialist?.name,
    action:
      specialist && active && resolvedRunId
        ? {
            label: t`Stop`,
            prominence: "destructive",
            busy: stop.pending,
            onPress: () => stop.run(resolvedRunId),
          }
        : null,
  });
  const notFound = missing || errorCode(detail.error) === "NOT_FOUND";
  const failed = (notFound ? null : detail.error) ?? list.error;
  const retry = () => {
    if (!notFound && detail.error) void detail.refetch({ cancelRefetch: false });
    else if (list.error) void list.refetch({ cancelRefetch: false });
  };
  return (
    <ScrollView
      style={[styles.screen, sideInsets]}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
    >
      {specialist ? (
        <>
          <View style={styles.summary}>
            <View style={styles.meta}>
              <SpecialistState status={specialist.status} />
              {specialist.profileName && specialist.profileName !== specialist.name ? (
                <Text style={styles.profile}>{specialist.profileName}</Text>
              ) : null}
            </View>
            {specialist.task ? (
              <Text selectable style={styles.task}>
                {specialist.task}
              </Text>
            ) : null}
            {active && specialist.progress ? (
              <Text selectable style={styles.progress}>
                {specialist.progress}
              </Text>
            ) : null}
          </View>
          {specialist.result ? (
            <ChatMarkdown palette={palette} colorScheme={colorScheme} streaming={false}>
              {specialist.result}
            </ChatMarkdown>
          ) : null}
          {specialist.transcript?.length ? (
            <SpecialistTranscript messages={specialist.transcript} result={specialist.result} />
          ) : null}
        </>
      ) : notFound ? (
        <ErrorState inline message={t`Specialist not found`} />
      ) : failed ? null : (
        <LoadingState inline />
      )}
      {failed ? (
        specialist && !notFound ? (
          // A failure beside what is already shown stays a quiet line under it.
          <LoadFailure
            lastSyncedAt={detail.error ? detail.dataUpdatedAt : list.dataUpdatedAt}
            message={errorText(failed)}
            onRetry={retry}
          />
        ) : (
          <ErrorState inline message={errorText(failed)} onRetry={retry} />
        )
      ) : null}
      {stop.error ? (
        <EmptyState
          inline
          alert
          symbol={{ ios: "exclamationmark.triangle", android: "alert-circle-outline" }}
          title={errorText(stop.error)}
          action={{ label: t`Dismiss`, onPress: stop.reset }}
        />
      ) : null}
    </ScrollView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { flexGrow: 1, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 40, gap: 24 },
    // What it was asked and how far it got, on one card above its report.
    summary: {
      ...shape.card,
      padding: 16,
      gap: 12,
      backgroundColor: native.groupedCell,
    },
    meta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 },
    profile: { flexShrink: 1, color: native.label, ...typeScale.cardTitle },
    task: { color: native.label, ...typeScale.body },
    progress: { color: native.secondaryLabel, ...typeScale.secondary },
  });
}
