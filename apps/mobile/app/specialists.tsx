import { useLingui } from "@lingui/react/macro";
import type { Specialist } from "@rakazo/contracts";
import { useRouter } from "expo-router";
import { FlatList, StyleSheet } from "react-native";
import { SpecialistRow } from "../components/specialists/specialist-row";
import { LoadFailure } from "../components/ui/load-failure";
import { EmptyState, ErrorState, SkeletonList } from "../components/ui/screen-state";
import { errorText } from "../lib/api/user-error";
import { useSideInsets } from "../lib/layout/side-insets";
import { native, useThemedStyles } from "../lib/native/native";
import { useSpecialists } from "../lib/specialists/use-specialists";

/** The temporary specialists the Chief of Staff has started, newest work first. */
export default function SpecialistsScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const styles = useThemedStyles(createStyles);
  const specialists = useSpecialists();
  const sideInsets = useSideInsets();
  const retry = () => void specialists.refetch({ cancelRefetch: false });
  const failure = specialists.error ? (
    specialists.data ? (
      <LoadFailure
        message={errorText(specialists.error)}
        lastSyncedAt={specialists.dataUpdatedAt}
        onRetry={retry}
      />
    ) : (
      <ErrorState inline message={errorText(specialists.error)} onRetry={retry} />
    )
  ) : undefined;
  const open = (specialist: Specialist) =>
    router.push({ pathname: "/specialist", params: { runId: specialist.runId } });
  return (
    <FlatList
      style={[styles.screen, sideInsets]}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      data={specialists.data}
      keyExtractor={(specialist) => specialist.runId}
      renderItem={({ item }) => <SpecialistRow specialist={item} onPress={open} />}
      ListHeaderComponent={specialists.data?.length ? failure : undefined}
      ListEmptyComponent={
        failure ??
        (specialists.isPending ? (
          <SkeletonList rows={3} tile detail cardGap={styles.content.gap} />
        ) : (
          <EmptyState
            symbol={{ ios: "person.2", android: "people-outline" }}
            title={t`No specialists yet`}
          />
        ))
      }
    />
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { flexGrow: 1, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32, gap: 10 },
  });
}
