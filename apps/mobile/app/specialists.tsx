import { useLingui } from "@lingui/react/macro";
import type { Specialist } from "@rakazo/contracts";
import { useRouter } from "expo-router";
import { FlatList, StyleSheet } from "react-native";
import { SpecialistRow } from "../components/specialists/specialist-row";
import { EmptyState, ErrorState, LoadingState } from "../components/ui/screen-state";
import { errorText } from "../lib/api/user-error";
import { native, useThemedStyles } from "../lib/native/native";
import { useSpecialists } from "../lib/specialists/use-specialists";

/** The temporary specialists the Chief of Staff has started, newest work first. */
export default function SpecialistsScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const styles = useThemedStyles(createStyles);
  const specialists = useSpecialists();
  const open = (specialist: Specialist) =>
    router.push({ pathname: "/specialist", params: { runId: specialist.runId } });
  return (
    <FlatList
      style={styles.screen}
      contentInsetAdjustmentBehavior="automatic"
      data={specialists.data}
      keyExtractor={(specialist) => specialist.runId}
      renderItem={({ item }) => <SpecialistRow specialist={item} onPress={open} />}
      ListEmptyComponent={
        specialists.error ? (
          <ErrorState
            inline
            message={errorText(specialists.error)}
            onRetry={() => void specialists.refetch({ cancelRefetch: false })}
          />
        ) : specialists.isPending ? (
          <LoadingState />
        ) : (
          <EmptyState
            symbol={{ ios: "person.2", android: "people-outline" }}
            title={t`No specialists yet`}
          />
        )
      }
    />
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
  });
}
