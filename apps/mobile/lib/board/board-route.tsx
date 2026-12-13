import { hasLab } from "@rakazo/contracts";
import { useFocusEffect, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import { ErrorState, LoadingState } from "../../components/ui/screen-state";
import { errorText } from "../api/user-error";
import { accountRpcQuery } from "../query/query";
import { useScreenQuery } from "../query/screen-query";

export function BoardRoute({ children }: { children: ReactNode }) {
  const account = useScreenQuery(accountRpcQuery("me"));
  // A failed refresh also counts as fetched. Only a successful read on this visit
  // can admit the screen, then later refresh failures must not unmount a draft.
  const [verified, setVerified] = useState(false);
  useEffect(() => {
    if (account.isFetchedAfterMount && account.isSuccess) setVerified(true);
  }, [account.isFetchedAfterMount, account.isSuccess]);

  if (!verified || !account.data) {
    return account.isFetchedAfterMount && account.isError && !account.isFetching ? (
      <ErrorState message={errorText(account.error)} onRetry={() => void account.refetch()} />
    ) : (
      <LoadingState />
    );
  }
  return hasLab(account.data.labs, "board") ? children : <DismissBoard />;
}

function DismissBoard() {
  const router = useRouter();
  useFocusEffect(
    useCallback(() => {
      router.dismissTo("/");
    }, [router]),
  );
  return null;
}
