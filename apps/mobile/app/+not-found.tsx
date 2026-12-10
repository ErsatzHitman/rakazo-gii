import { useRouter } from "expo-router";
import { useEffect } from "react";

/** An unknown link, such as one from a newer server, returns to the start screen instead of
 * showing a developer page. The start screen already open is reused; with none, this replaces itself. */
export default function NotFound() {
  const router = useRouter();
  useEffect(() => {
    router.dismissTo("/");
  }, [router]);
  return null;
}
