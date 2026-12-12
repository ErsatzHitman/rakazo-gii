import { useLingui } from "@lingui/react/macro";
import { EmptyState } from "../../components/ui/screen-state";
import { pageLoadProblem } from "./pages";

/**
 * A page or list that could not be read, said in the user's language with Try again; a page that
 * is gone (when `gone` names it) says so instead, as trying again cannot bring it back.
 */
export function PageLoadFailure({
  error,
  fallback,
  gone,
  onRetry,
  retrying,
}: {
  error: unknown;
  fallback: string;
  gone?: string;
  onRetry: () => void;
  retrying?: boolean;
}) {
  const { t } = useLingui();
  const problem = pageLoadProblem(error);
  const message =
    problem === "gone" && gone
      ? gone
      : problem === "offline"
        ? t`Could not reach the server`
        : fallback;
  return (
    <EmptyState
      alert
      inline
      title={message}
      symbol={
        problem === "offline"
          ? { ios: "wifi.slash", android: "cloud-offline-outline" }
          : { ios: "doc", android: "document-outline" }
      }
      action={
        message === gone ? undefined : { label: t`Try again`, busy: retrying, onPress: onRetry }
      }
    />
  );
}
