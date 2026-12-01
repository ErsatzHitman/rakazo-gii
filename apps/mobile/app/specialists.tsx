import type { Specialist } from "@rakazo/contracts";
import { useRouter } from "expo-router";
import { ActivityIndicator, FlatList, StyleSheet, View } from "react-native";
import { SpecialistRow } from "../components/specialists/specialist-row";
import { LoadFailure } from "../components/ui/load-failure";
import { errorText } from "../lib/api/user-error";
import { native, useThemedStyles } from "../lib/native/native";
import { useSpecialists } from "../lib/specialists/use-specialists";

/** The temporary specialists the Chief of Staff has started, newest work first. */
export default function SpecialistsScreen() {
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
          <View style={styles.notice}>
            <LoadFailure
              message={errorText(specialists.error)}
              onRetry={() => void specialists.refetch({ cancelRefetch: false })}
            />
          </View>
        ) : specialists.isPending ? (
          <ActivityIndicator style={styles.notice} color={native.secondaryLabel} />
        ) : undefined
      }
    />
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    notice: { padding: 20 },
  });
}
