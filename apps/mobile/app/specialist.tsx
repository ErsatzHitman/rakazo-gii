import { useLingui } from "@lingui/react/macro";
import { ChatMarkdown } from "@rakazo/chat-ui/native";
import { errorCode } from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import { useLocalSearchParams } from "expo-router";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SpecialistTranscript } from "../components/specialists/specialist-transcript";
import { LoadFailure } from "../components/ui/load-failure";
import { ErrorState, LoadingState } from "../components/ui/screen-state";
import { errorText } from "../lib/api/user-error";
import { mobileTokens } from "../lib/appearance/appearance";
import { useSideInsets } from "../lib/layout/side-insets";
import { native, useResolvedAppearance, useThemedStyles } from "../lib/native/native";
import { useScreenHeader } from "../lib/navigation/screen-header";
import { specialistTranscriptTurns } from "../lib/specialists/specialist-transcript";
import {
  specialistIsActive,
  specialistStatusWord,
  specialistTone,
  specialistToneColor,
} from "../lib/specialists/specialists";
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
  const turns = specialistTranscriptTurns(specialist?.transcript ?? []);
  const lastTurn = turns.at(-1);
  const resultInTranscript =
    lastTurn?.role === "bot" && lastTurn.text === specialist?.result?.trim();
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
  const failed = (notFound ? null : detail.error) ?? list.error ?? stop.error;
  const retry = () => {
    if (detail.error) void detail.refetch({ cancelRefetch: false });
    else if (list.error) void list.refetch({ cancelRefetch: false });
    else stop.reset();
  };
  return (
    <ScrollView
      style={[styles.screen, sideInsets]}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
    >
      {specialist ? (
        <>
          <Text
            style={[
              styles.status,
              { color: specialistToneColor(specialistTone(specialist.status)) },
            ]}
          >
            {specialistStatusWord(specialist.status)}
          </Text>
          {specialist.profileName && specialist.profileName !== specialist.name ? (
            <Text style={styles.progress}>{specialist.profileName}</Text>
          ) : null}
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
          {specialist.result && !resultInTranscript ? (
            <ChatMarkdown palette={palette} colorScheme={colorScheme} streaming={false}>
              {specialist.result}
            </ChatMarkdown>
          ) : null}
          {turns.length ? (
            <View style={styles.transcript}>
              <SpecialistTranscript turns={turns} />
            </View>
          ) : null}
        </>
      ) : notFound ? (
        <ErrorState inline message={t`Specialist not found`} />
      ) : failed ? null : (
        <LoadingState inline />
      )}
      {failed ? (
        specialist || notFound ? (
          // A failure beside what is already shown stays a quiet line under it.
          <LoadFailure message={errorText(failed)} onRetry={retry} />
        ) : (
          <ErrorState inline message={errorText(failed)} onRetry={retry} />
        )
      ) : null}
    </ScrollView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32, gap: 14 },
    status: { ...typeScale.caption },
    task: { color: native.label, ...typeScale.body },
    progress: { color: native.secondaryLabel, ...typeScale.secondary },
    transcript: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: native.separator,
      paddingTop: 14,
    },
  });
}
