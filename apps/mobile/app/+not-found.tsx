import { Stack, useRouter } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";
import { useMobileTokens } from "../lib/native/native";

/** An unknown link, such as one from a newer server, returns to the start screen instead of
 * showing a developer page. The start screen already open is reused; with none, this replaces itself.
 * Until it does, the page is the bare canvas, with no header naming the route. */
export default function NotFound() {
  const router = useRouter();
  const tokens = useMobileTokens();
  useEffect(() => {
    router.dismissTo("/");
  }, [router]);
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flex: 1, backgroundColor: tokens.background }} />
    </>
  );
}
