import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { Routine } from "@rakazo/contracts";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, ScrollView, View } from "react-native";
import { RoutineList } from "../components/routines/routine-list";
import { useStackedSettings } from "../components/settings/settings-group";
import { EmptyState, ErrorState, SkeletonList } from "../components/ui/screen-state";
import { errorText } from "../lib/api/user-error";
import { useSideInsets } from "../lib/layout/side-insets";
import { native } from "../lib/native/native";
import { useScreenHeader } from "../lib/navigation/screen-header";
import { deviceTimeZone } from "../lib/routines/routine";
import {
  loadBotRoutines,
  removeBotRoutine,
  setRoutineActive,
  useBotRoutines,
} from "../lib/routines/routine-store";

export default function Routines() {
  const sideInsets = useSideInsets();
  const { t } = useLingui();
  const router = useRouter();
  const stacked = useStackedSettings();
  const { botId = "", name } = useLocalSearchParams<{ botId?: string; name?: string }>();
  const { routines, error } = useBotRoutines(botId);
  const [deleting, setDeleting] = useState(false);

  async function remove(routine: Routine) {
    setDeleting(true);
    try {
      await removeBotRoutine(botId, routine.id);
    } catch (cause) {
      Alert.alert(t`Could not delete routine`, errorText(cause, t`Try again.`));
    } finally {
      setDeleting(false);
    }
  }

  function confirmDelete(routine: Routine) {
    if (deleting) return;
    Alert.alert(
      routine.name.trim() ? t`Delete "${ph({ name: routine.name })}"?` : t`Delete this routine?`,
      t`This permanently deletes the routine and its run history.`,
      [
        { text: t`Cancel`, style: "cancel" },
        { text: t`Delete`, style: "destructive", onPress: () => void remove(routine) },
      ],
    );
  }

  const create = () =>
    router.push({ pathname: "/routine", params: { botId, botName: name, origin: "profile" } });
  // Only a list that has loaded and holds routines gets the plus; an empty one has its own pill.
  useScreenHeader({
    action: routines?.length
      ? { label: t`New routine`, icon: { ios: "plus", android: "add" }, onPress: create }
      : null,
  });

  if (routines?.length) {
    return (
      <RoutineList
        routines={routines}
        timeZone={deviceTimeZone()}
        canDelete={!deleting}
        onOpen={(routine) =>
          router.push({
            pathname: "/routine",
            params: { botId, botName: name, routineId: routine.id, origin: "profile" },
          })
        }
        onToggle={(routine, active) =>
          setRoutineActive(botId, routine, active, (cause) =>
            Alert.alert(t`Could not update routine`, errorText(cause, t`Try again.`)),
          )
        }
        onDelete={confirmDelete}
      />
    );
  }
  return (
    <ScrollView
      style={[{ flex: 1, backgroundColor: native.groupedPage }, sideInsets]}
      contentInsetAdjustmentBehavior="automatic"
    >
      {!botId ? (
        <ErrorState message={t`Could not load routines`} />
      ) : routines ? (
        <EmptyState
          symbol={{ ios: "clock.arrow.circlepath", android: "time-outline" }}
          title={t`Ask this Bot in chat to set up a routine.`}
          action={{ label: t`New routine`, onPress: create }}
        />
      ) : error ? (
        <ErrorState
          message={t`Could not load routines`}
          onRetry={() => void loadBotRoutines(botId)}
        />
      ) : (
        // One card per routine, as the loaded rows are.
        <View style={{ paddingHorizontal: stacked ? 8 : 16, paddingTop: 16, gap: 10 }}>
          {[0, 1, 2].map((row) => (
            <SkeletonList key={row} rows={1} detail />
          ))}
        </View>
      )}
    </ScrollView>
  );
}
