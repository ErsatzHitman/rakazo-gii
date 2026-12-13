import { useIsFocused, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  currentSessionGeneration,
  sessionSaveInProgress,
  snapshotSessionToken,
  subscribeSessionGeneration,
} from "../api/session";
import { AvatarScreenFocus } from "../bots/avatar-life";

const publicScreens = new Set(["index", "sign-in", "server", "share", "+not-found"]);

/** Share one check across the stack. A session being saved can temporarily read as signed out. */
export function useRouteSession(readySession: number | null, pathname: string) {
  const generation = useSyncExternalStore(subscribeSessionGeneration, currentSessionGeneration);
  const [checked, setChecked] = useState<
    { generation: number; signedIn: boolean } | { generation: number; failedPath: string }
  >();
  const current = checked?.generation === readySession ? checked : undefined;
  const known = current !== undefined && "signedIn" in current;
  useEffect(() => {
    if (generation !== readySession || known) return;
    let active = true;
    void snapshotSessionToken().then((snapshot) => {
      if (!active) return;
      // A storage failure closes this entry only. Try again on the next navigation.
      setChecked(
        snapshot.ok
          ? { generation, signedIn: Boolean(snapshot.value) }
          : { generation, failedPath: pathname },
      );
    });
    return () => {
      active = false;
    };
  }, [generation, readySession, known, pathname]);
  if (generation !== readySession) {
    // A rotation can still be finishing after the write. A failed sign-in never publishes ready.
    if ((known && current.signedIn) || sessionSaveInProgress()) return undefined;
    return false;
  }
  if (known) return current.signedIn;
  return current?.failedPath === pathname ? false : undefined;
}

export function RootScreen({
  name,
  signedIn,
  children,
}: {
  name: string;
  signedIn: boolean | undefined;
  children: ReactNode;
}) {
  const focused = useIsFocused();
  const router = useRouter();
  // Gate entry only. An open screen owns its sign-out or account deletion until cleanup finishes.
  const [entered, setEntered] = useState(publicScreens.has(name) || signedIn === true);
  useEffect(() => {
    if (entered || signedIn === undefined) return;
    if (signedIn) return setEntered(true);
    if (!focused) return;
    // Reuse the sign-in form underneath a warm link. Home chooses sign-in or sign-up on cold start.
    if (router.canGoBack()) router.back();
    else router.dismissTo("/");
  }, [entered, signedIn, focused, router]);
  if (!entered) return null;
  return <AvatarScreenFocus value={focused}>{children}</AvatarScreenFocus>;
}
