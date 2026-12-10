import { useLingui } from "@lingui/react/macro";
import type { Specialist } from "@rakazo/contracts";
import { useRouter } from "expo-router";
import { FlatList, StyleSheet, View } from "react-native";
import { SpecialistRow } from "../components/specialists/specialist-row";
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
  const failure = specialists.error ? (
    <ErrorState
      inline
      message={errorText(specialists.error)}
      onRetry={() => void specialists.refetch({ cancelRefetch: false })}
    />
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
      ItemSeparatorComponent={Separator}
      ListHeaderComponent={specialists.data?.length ? failure : undefined}
      ListEmptyComponent={
        failure ??
        (specialists.isPending ? (
          <SkeletonList rows={3} detail />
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

function Separator() {
  const styles = useThemedStyles(createStyles);
  return <View style={styles.separator} />;
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { flexGrow: 1, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 32 },
    separator: { height: StyleSheet.hairlineWidth, backgroundColor: native.separator },
  });
}
