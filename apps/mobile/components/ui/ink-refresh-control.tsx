import type { RefreshControlProps } from "react-native";
import { RefreshControl } from "react-native";
import { useMobileTokens } from "../../lib/native/native";

/** Pull-to-refresh in the app's ink colours: a muted spinner on iOS, a glass disc on Android. */
export function InkRefreshControl(props: RefreshControlProps) {
  const tokens = useMobileTokens();
  return (
    <RefreshControl
      colors={[tokens.foreground]}
      progressBackgroundColor={tokens.glassFill}
      tintColor={tokens.mutedForeground}
      {...props}
    />
  );
}
