import { hasLab } from "@rakazo/contracts";
import { Redirect } from "expo-router";
import type { ReactNode } from "react";
import { ErrorState, LoadingState } from "../../components/ui/screen-state";
import { errorText } from "../api/user-error";
import { accountRpcQuery } from "../query/query";
import { useScreenQuery } from "../query/screen-query";

export function BoardRoute({ children }: { children: ReactNode }) {
  const { data, error, refetch } = useScreenQuery(accountRpcQuery("me"));
  if (!data) {
    return error ? (
      <ErrorState message={errorText(error)} onRetry={() => void refetch()} />
    ) : (
      <LoadingState />
    );
  }
  return hasLab(data.labs, "board") ? children : <Redirect href="/" />;
}
