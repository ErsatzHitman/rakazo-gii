import { useLingui } from "@lingui/react/macro";
import type { RoutineRun } from "@rakazo/contracts";
import { formatRoutineRunAt } from "@rakazo/core";
import { routineRunLateLabel, runStatusLabel } from "@rakazo/i18n/activity";
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useDateLocale } from "../../lib/i18n/i18n";
import { routineRunDestination, useRoutineRuns } from "../../lib/routines/routine-runs";
import { RunErrorSheet, useRunError } from "../cards/run-error-sheet";
import { NativeActionButton } from "../native/native-action-button";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { RowIcon } from "../ui/row-accessories";
import { EmptyState, SkeletonList } from "../ui/screen-state";

export function RoutineRunHistory({ routineId }: { routineId: string }) {
  const { t } = useLingui();
  const router = useRouter();
  const history = useRoutineRuns(routineId);
  const [errorDetails, setErrorDetails] = useState<string | null>(null);
  if (!history.runs) {
    if (!history.failed) return <SkeletonList rows={5} leading detail />;
    return (
      <View accessibilityRole="alert">
        <EmptyState
          inline
          symbol={{ ios: "exclamationmark.triangle", android: "alert-circle-outline" }}
          title={t`Could not load run history`}
          action={{ label: t`Try again`, onPress: history.retry }}
        />
      </View>
    );
  }
  if (history.runs.length === 0 && !history.failed) {
    return (
      <EmptyState
        inline
        symbol={{ ios: "clock.arrow.circlepath", android: "time-outline" }}
        title={t`No runs yet`}
      />
    );
  }
  return (
    <>
      <SettingsGroup>
        {history.runs.map((run) => {
          const destination = routineRunDestination(run);
          const error = run.status === "failed" ? run.error : null;
          return (
            <RunRow
              key={run.id}
              marked
              run={run}
              error={error}
              onPress={
                destination
                  ? () => router.dismissTo(destination)
                  : error
                    ? () => setErrorDetails(error)
                    : undefined
              }
            />
          );
        })}
        {history.failed ? (
          <SettingsRow key="failed" title={t`Could not load run history`} dimmed />
        ) : null}
      </SettingsGroup>
      {history.hasOlder ? (
        <NativeActionButton
          label={t`Load older runs`}
          variant="text"
          prominence="secondary"
          busy={history.loadingOlder}
          onPress={history.loadOlder}
        />
      ) : null}
      <RunErrorSheet details={errorDetails} onClose={() => setErrorDetails(null)} />
    </>
  );
}

function RunRow({
  run,
  error,
  onPress,
}: {
  /** SettingsGroup sees this wrapper, not the icon on its inner row. */
  marked: true;
  run: RoutineRun;
  error: string | null;
  onPress: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const dateLocale = useDateLocale();
  const failure = useRunError(error);
  const time = formatRoutineRunAt(run, dateLocale);
  const outcome = run.status !== "completed" ? runStatusLabel(run.status) : undefined;
  return (
    <SettingsRow
      accessibilityRole={onPress ? "button" : undefined}
      leading={
        run.status === "failed" ? (
          <RowIcon ios="exclamationmark.circle" android="alert-circle-outline" destructive />
        ) : run.status === "completed" ? (
          <RowIcon ios="checkmark.circle" android="checkmark-circle-outline" />
        ) : (
          <RowIcon ios="clock" android="time-outline" />
        )
      }
      prominent={outcome !== undefined}
      title={outcome ?? time}
      detail={failure?.summary ?? routineRunLateLabel(run)}
      value={outcome ? time : run.messageId ? undefined : t`No reply`}
      chevron={onPress ? "right" : undefined}
      onPress={onPress}
    />
  );
}
