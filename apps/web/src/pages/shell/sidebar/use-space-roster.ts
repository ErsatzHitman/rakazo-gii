import type { AppBootstrap, Bot, ComputerStatus, Me, Space } from "@rakazo/contracts";
import { replaceEqualDeep } from "@tanstack/react-query";
import type { RefObject } from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import {
  applyAccountCapabilities,
  peekBootstrapSeed,
  takeInitialBootstrap,
} from "../../../lib/bootstrap";
import { initialBootstrapTarget, linkedBotRoute } from "../../../lib/bootstrap-target";
import { markOnce } from "../../../lib/platform/performance";
import type { ChatTarget } from "../../../lib/query/query";
import {
  lastChatKey,
  lastChatOf,
  queryClient,
  seedOnLeave,
  spaceSeedKey,
} from "../../../lib/query/query";
import type { createSpaceRpc } from "../../../lib/query/rpc";
import { useEventListener } from "../../../lib/use-event-listener";
import type { ThreadState } from "../chat/use-thread-state";
import type { useShellNavigation } from "../use-shell-navigation";
import { firstThreadRoute } from "../use-shell-navigation";
import { createRosterSignals } from "./roster-signals";

type Navigation = ReturnType<typeof useShellNavigation>;
type ChatRoute = NonNullable<ReturnType<typeof initialBootstrapTarget>>;

function routeChatListed(route: ChatRoute, bots: readonly Bot[]) {
  return bots.some((bot) => bot.id === route.botId);
}

/** Start a revisited Space with its last roster while fresh bootstrap data loads. */
export function useSpaceRosterSeed(
  userId: string | null,
  spaceId: string | null,
  botId: string | undefined,
) {
  const [initial] = useState(() => {
    const primed = peekBootstrapSeed(botId);
    if (primed) return { seed: primed, startChat: undefined };
    const seed = queryClient.getQueryData(spaceSeedKey(userId, spaceId));
    const lastChat = queryClient.getQueryData(lastChatKey(userId, spaceId));
    return { seed, startChat: botId ? undefined : lastChatOf(seed, lastChat) };
  });
  return initial;
}

/** The space's Chief of Staff and spaces, refreshed while the shell is open. */
export function useSpaceRoster({
  rpc,
  seed,
  redirectKeepingOverlay,
}: {
  rpc: ReturnType<typeof createSpaceRpc>;
  seed: AppBootstrap | undefined;
  redirectKeepingOverlay: Navigation["redirectKeepingOverlay"];
}) {
  const [bots, setBots] = useState<Bot[]>(seed?.bots ?? []);
  const botsRef = useRef(bots);
  botsRef.current = bots;
  const [spaces, setSpaces] = useState<Space[]>(seed?.spaces ?? []);
  const [initialBotsLoaded, setInitialBotsLoaded] = useState(Boolean(seed));
  // A failed first load falls back to the shell, whose re-reads and footer can still recover.
  const [initialLoadFailed, setInitialLoadFailed] = useState(false);
  const [bootstrapMe, setBootstrapMe] = useState<Me | null | undefined>(seed?.me);
  // Set when the first load failed without a seed: roster re-reads then fetch the account too,
  // or what it decides (Labs, Billing, ...) would stay hidden until a reload.
  const meMissingRef = useRef(false);
  const accountLoadFailed = useCallback(() => {
    meMissingRef.current = true;
    setBootstrapMe(null);
  }, []);
  // An account arriving another way (a settings save) is newer than a pending re-read, and a
  // shell that is gone must not apply its account over the next one's.
  useEffect(() => {
    if (bootstrapMe) meMissingRef.current = false;
  }, [bootstrapMe]);
  useEffect(
    () => () => {
      meMissingRef.current = false;
    },
    [],
  );
  const callsEnabledRef = useRef(false);
  useEffect(() => {
    callsEnabledRef.current = bootstrapMe?.phoneCallsEnabled === true;
  }, [bootstrapMe?.phoneCallsEnabled]);
  const botsRefreshEpoch = useRef(0);
  const botsRefreshApplied = useRef(0);
  const renderedPath = useRef("");
  renderedPath.current = useLocation().pathname;
  /** Whether the switch to another space that has begun is still on its way; null between switches. */
  const switchingSpace = useRef<(() => boolean) | null>(null);

  /** The chat the URL names now, not at the shell's last render; null on another page's URL. */
  const liveRoute = useCallback((): ChatRoute | null => {
    const { pathname } = window.location;
    const route = initialBootstrapTarget(pathname, false);
    if (!route || route.botId) return route;
    // Only the router knows which chatless paths under /app are the shell's: those it rendered.
    return pathname === renderedPath.current ? route : null;
  }, []);

  const refreshBots = useCallback(async () => {
    markOnce("rk:renderer:bots-request-start");
    const request = ++botsRefreshEpoch.current;
    if (meMissingRef.current) {
      // Apart from the roster, so a failing account read cannot hold it back. The RPC client
      // reports a transport failure and the API a server one; the flag stays set, so the next
      // re-read tries again.
      void rpc.me().then(
        (me) => {
          if (!meMissingRef.current) return;
          meMissingRef.current = false;
          applyAccountCapabilities(me);
          setBootstrapMe((previous) => previous ?? me);
        },
        () => {},
      );
    }
    const navigation = await rpc.spaces.list();
    const list = navigation.current.bots;
    markOnce("rk:renderer:bots-response");
    if (request !== botsRefreshEpoch.current) return;
    // Keeping unchanged values lets a re-read that found nothing new skip rendering.
    setBots((previous) => replaceEqualDeep(previous, list));
    setSpaces((previous) => replaceEqualDeep(previous, navigation.spaces));
    setInitialBotsLoaded(true);
    botsRefreshApplied.current = request;
    const route = liveRoute();
    if (!route) return;
    // The chat a switch is opening is in the other space's roster, and moving the route cancels it.
    if (switchingSpace.current?.()) return;
    if (!routeChatListed(route, list)) redirectKeepingOverlay(firstThreadRoute(list));
  }, [liveRoute]);

  /**
   * Leaves the route alone while `live` says a switch to another space is on its way. The switch
   * calls the returned function when it is over; one that stayed in this space has its route
   * checked then, since nothing repaired it meanwhile.
   */
  const beginSpaceSwitch = useCallback(
    (live: () => boolean) => {
      switchingSpace.current = live;
      return (leftSpace: boolean) => {
        // A newer switch has taken over, and checks the route when it ends.
        if (switchingSpace.current !== live) return;
        switchingSpace.current = null;
        if (!leftSpace) void refreshBots().catch(() => undefined);
      };
    },
    [refreshBots],
  );

  return {
    bots,
    setBots,
    botsRef,
    spaces,
    setSpaces,
    setInitialBotsLoaded,
    initialBotsLoaded,
    initialLoadFailed,
    setInitialLoadFailed,
    bootstrapMe,
    setBootstrapMe,
    accountLoadFailed,
    callsEnabledRef,
    botsRefreshApplied,
    switchingSpace,
    liveRoute,
    beginSpaceSwitch,
    refreshBots,
  };
}

export type SpaceRoster = ReturnType<typeof useSpaceRoster>;

/**
 * Loads the space's bootstrap, keeps the roster current, and saves what the shell showed so a
 * revisit paints at once. Returns what the server's roster signals drive.
 */
export function useSpaceBootstrap({
  roster,
  thread,
  commitComputer,
  userId,
  shellSpaceId,
  seed,
  startChat,
  botId,
  chat,
  redirectKeepingOverlay,
  openSpaceChat,
}: {
  roster: SpaceRoster;
  thread: ThreadState;
  commitComputer: (next: ComputerStatus | null) => void;
  userId: string | undefined;
  shellSpaceId: string | null;
  seed: AppBootstrap | undefined;
  startChat: ChatTarget | undefined;
  botId: string | undefined;
  chat: ChatTarget | undefined;
  redirectKeepingOverlay: Navigation["redirectKeepingOverlay"];
  /** Opens a linked chat that lives in another of the user's Spaces. */
  openSpaceChat: RefObject<(spaceId: string, path: string) => void>;
}) {
  const {
    bots,
    setBots,
    spaces,
    setSpaces,
    setInitialBotsLoaded,
    setInitialLoadFailed,
    bootstrapMe,
    setBootstrapMe,
    accountLoadFailed,
    callsEnabledRef,
    botsRefreshApplied,
    switchingSpace,
    liveRoute,
    refreshBots,
  } = roster;
  const { snapshotRef, commitSnapshot, setRoutines, setRoutinesBotId, bootstrappedThread } = thread;
  // Until the route names the chat reopened from cache, that chat stands in for it.
  const routeChat = botId ? undefined : startChat;
  const refreshRosterRef = useRef<() => void>(() => {});
  const [rosterSignals] = useState(() => createRosterSignals(() => refreshRosterRef.current()));

  function saveSeed(bootstrap: AppBootstrap, chat?: ChatTarget) {
    // With no space chosen the server picks one, so a shell reopened that way looks there too.
    for (const spaceId of shellSpaceId ? [bootstrap.me.spaceId] : [bootstrap.me.spaceId, null]) {
      queryClient.setQueryData(spaceSeedKey(userId ?? null, spaceId), bootstrap);
      if (chat) queryClient.setQueryData(lastChatKey(userId ?? null, spaceId), chat);
    }
  }
  const seedStateRef = useRef<
    | (Omit<AppBootstrap, "thread" | "routines" | "me" | "firstBotDue"> & {
        me?: Me | null;
        chat: ChatTarget | undefined;
      })
    | null
  >(null);
  seedStateRef.current = {
    chat,
    me: bootstrapMe,
    bots,
    groups: [],
    botSections: [],
    archivedBots: [],
    archivedGroups: [],
    spaces,
  };
  useLayoutEffect(() => {
    if (routeChat) redirectKeepingOverlay(`/app/${routeChat.botId}`);
    // Leaving for another page or space keeps the sidebar and open chat to reopen with.
    return () => {
      const state = seedStateRef.current;
      if (!state?.me) return;
      const { me, chat, ...lists } = state;
      const previous = queryClient.getQueryData(spaceSeedKey(userId ?? null, me.spaceId));
      if (!previous) return;
      saveSeed(seedOnLeave(previous, { ...lists, me }, chat, snapshotRef.current), chat);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const appliedAtStart = botsRefreshApplied.current;
    void takeInitialBootstrap(botId ?? startChat?.botId)
      .then((bootstrap) => {
        // Kept for the space it belongs to, so switching back to it can paint at once.
        saveSeed(bootstrap);
        if (cancelled) return;
        setBootstrapMe(bootstrap.me);
        // Skip list/route writes only if a later refreshBots() successfully
        // committed (failed refreshes bump epoch but not botsRefreshApplied).
        const applyBotLists = appliedAtStart === botsRefreshApplied.current;
        if (applyBotLists) {
          setBots(bootstrap.bots);
          setSpaces(bootstrap.spaces);
          setInitialBotsLoaded(true);
        }
        // A seeded shell already loads its chat live; this older copy must not replace it.
        if (!seed && bootstrap.thread) {
          bootstrappedThread.current = bootstrap.thread;
          commitSnapshot(bootstrap.thread);
          commitComputer(bootstrap.thread.computer ?? null);
          setRoutines(bootstrap.routines);
          setRoutinesBotId(bootstrap.thread.botId ?? null);
          markOnce("rk:renderer:bots-response");
          markOnce("rk:renderer:thread-response");
        }
        // The user may have opened another chat while this loaded, so the route is read now.
        const route = liveRoute();
        // A switch begun meanwhile is taking the user elsewhere, and moving the route cancels it.
        if (!route || switchingSpace.current?.()) return;
        // Checked before the roster gate: a refresh that landed first may already have moved away.
        // The server placed the chat this load asked about, so the route must still name it.
        const linked =
          route.botId !== botId
            ? undefined
            : linkedBotRoute(bootstrap, botId, window.location.search);
        if (linked) {
          openSpaceChat.current(linked.spaceId, linked.path);
          return;
        }
        if (!applyBotLists) return;
        // The shell moves only if the chat its route names is gone.
        if (routeChatListed(route, bootstrap.bots)) return;
        const selectedBotId = bootstrap.thread?.botId ?? bootstrap.bots[0]?.id;
        if (selectedBotId) redirectKeepingOverlay(`/app/${selectedBotId}`);
      })
      .catch(() => {
        if (cancelled) return;
        if (!seed) accountLoadFailed();
        return refreshBots().catch(() => {
          if (!cancelled) setInitialLoadFailed(true);
        });
      })
      // Only the load whose answer was applied lets held re-reads go: one answering for an effect
      // already torn down would let them repair the route before the kept load places its chat.
      .finally(() => {
        if (!cancelled) rosterSignals.firstLoadSettled();
      });
    let refreshTimer: number | undefined;
    refreshRosterRef.current = () => {
      if (document.visibilityState !== "visible" && !callsEnabledRef.current) return;
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => void refreshBots().catch(() => undefined), 50);
    };
    return () => {
      cancelled = true;
      refreshRosterRef.current = () => {};
      window.clearTimeout(refreshTimer);
    };
  }, []);
  // Held back like the server's signals, so neither re-reads before the first load has answered.
  useEventListener(window, "focus", rosterSignals.changed);
  useEventListener(document, "visibilitychange", rosterSignals.changed);
  return rosterSignals;
}
