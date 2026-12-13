import { useLingui } from "@lingui/react/macro";
import type { Ticket, TicketStatus } from "@rakazo/contracts";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert, ScrollView, StyleSheet } from "react-native";
import { EmptyState, ErrorState, Reveal, useLoadedLate } from "../components/ui/screen-state";
import { errorText } from "../lib/api/user-error";
import { boardSections } from "../lib/board/board";
import { BoardList } from "../lib/board/board-list";
import { BoardRoute } from "../lib/board/board-route";
import { BoardSkeleton } from "../lib/board/board-skeleton";
import { useSideInsets } from "../lib/layout/side-insets";
import { native, useThemedStyles } from "../lib/native/native";
import { useScreenHeader } from "../lib/navigation/screen-header";
import { queryClient, rpcQuery, useSave } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";
import { useBackToSettings } from "../lib/settings/back-to-settings";

/** The Space's ticket board: every column, with the status changed in place. */
export default function BoardScreen() {
  useBackToSettings();
  return (
    <BoardRoute>
      <Board />
    </BoardRoute>
  );
}

function Board() {
  const { t } = useLingui();
  const router = useRouter();
  const styles = useThemedStyles(createStyles);
  const sideInsets = useSideInsets();
  const [refreshingEmpty, setRefreshingEmpty] = useState(false);
  const listRead = rpcQuery("tickets/list", {});
  const list = useScreenQuery(listRead);
  const move = useSave({
    save: async (change: { ticket: Ticket; status: TicketStatus }, send) => {
      const updated = await send("tickets/move", { id: change.ticket.id, status: change.status });
      // The moved row stays moved even if the read after it fails.
      queryClient.setQueryData(
        listRead.queryKey,
        (current) =>
          current && {
            ...current,
            tickets: [updated, ...current.tickets.filter((row) => row.id !== updated.id)],
          },
      );
    },
    stale: [listRead.queryKey],
    onFailed: (cause) => Alert.alert(t`Could not move the ticket`, errorText(cause, t`Try again.`)),
  });
  useScreenHeader({
    action: {
      label: t`New ticket`,
      icon: { ios: "plus", android: "add" },
      onPress: () => router.push("/new-ticket"),
    },
  });
  const tickets = list.data?.tickets;
  const loadedLate = useLoadedLate(Boolean(tickets));
  const error = list.error ? errorText(list.error, t`Try again.`) : "";

  if (!tickets || tickets.length === 0) {
    const loading = !tickets && (list.isFetching || !list.error);
    async function refreshEmpty() {
      setRefreshingEmpty(true);
      try {
        await list.refetch({ cancelRefetch: false });
      } finally {
        setRefreshingEmpty(false);
      }
    }
    if (loading) {
      return (
        <ScrollView
          style={[styles.screen, sideInsets]}
          contentContainerStyle={styles.content}
          contentInsetAdjustmentBehavior="automatic"
        >
          <BoardSkeleton />
        </ScrollView>
      );
    }
    return (
      <ScrollView style={[styles.screen, sideInsets]} contentInsetAdjustmentBehavior="automatic">
        {error ? (
          <ErrorState message={error} onRetry={() => void list.refetch()} />
        ) : (
          <EmptyState
            symbol={{ ios: "square.grid.2x2", android: "grid-outline" }}
            title={t`No tickets yet.`}
            action={{
              label: t`Refresh`,
              busy: refreshingEmpty,
              onPress: () => void refreshEmpty(),
            }}
          />
        )}
      </ScrollView>
    );
  }
  return (
    <Reveal when={loadedLate} style={styles.screen}>
      <BoardList
        sections={boardSections(tickets)}
        error={error}
        refreshFailures={list.errorUpdateCount}
        moving={move.pending}
        movingId={move.pending ? move.input?.ticket.id : undefined}
        onMove={(ticket, status) => move.run({ ticket, status })}
        onRefresh={async () => {
          await list.refetch();
        }}
      />
    </Reveal>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32 },
  });
}
