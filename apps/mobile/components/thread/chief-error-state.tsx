import { useLingui } from "@lingui/react/macro";
import { ScrollView } from "react-native";
import type { LoadFailureKind } from "../../lib/api/user-error";
import { EmptyState } from "../ui/screen-state";

const SYMBOLS = {
  offline: { ios: "wifi.slash", android: "cloud-offline-outline" },
  session: { ios: "person.crop.circle.badge.exclamationmark", android: "person-circle-outline" },
  server: { ios: "exclamationmark.icloud", android: "cloud-outline" },
  other: { ios: "exclamationmark.circle", android: "alert-circle-outline" },
} as const;

/** Centered, like the system's content-unavailable view: what went wrong, then what to do. */
export function ChiefErrorState({
  kind,
  message,
  loading,
  onRetry,
  onSignIn,
}: {
  kind: LoadFailureKind;
  /** Shown under the title only when the cause is unknown. */
  message: string;
  /** A retry is in flight: the failure stays, with a spinner in place of the action. */
  loading: boolean;
  onRetry: () => void;
  onSignIn: () => void;
}) {
  const { t } = useLingui();
  const title =
    kind === "offline"
      ? t`Could not reach the server`
      : kind === "session"
        ? t`Your session expired`
        : kind === "server"
          ? t`The server had a problem`
          : t`Could not load chats`;
  return (
    <ScrollView
      accessibilityRole="alert"
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}
    >
      <EmptyState
        inline
        symbol={SYMBOLS[kind]}
        title={title}
        detail={kind === "other" && message !== title ? message : undefined}
        action={{
          label: kind === "session" ? t`Sign in` : t`Try again`,
          onPress: kind === "session" ? onSignIn : onRetry,
          busy: loading,
        }}
      />
    </ScrollView>
  );
}
