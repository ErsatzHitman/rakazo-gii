import type { RefObject } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { rpc } from "../api/api";
import type { MobileBot } from "../api/mobile-types";
import { retainUnchangedBotRoster } from "../bots/bot-roster";
import { queryClient, rpcQuery } from "../query/query";
import { loadSavedChief } from "./saved-chats";

/** The Space's bots, which is the Chief of Staff, refreshed on demand. */
export function useThreadBots({
  botId,
  activeBotId,
}: {
  botId: string;
  /** The bot whose conversation is open now, read when a refresh answers. */
  activeBotId: RefObject<string | undefined>;
}) {
  const activeTarget = useRef(botId);
  activeTarget.current = botId;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const refreshGeneration = useRef(0);
  const appliedGeneration = useRef(0);
  // What the last load in this Space read, so rows draw with their bot colours at once and the
  // refresh only redraws them when it changed. It may predate a rename, so the conversation
  // names its bot from it only once its own read has arrived.
  const [bots, setBots] = useState<MobileBot[]>(
    () => queryClient.getQueryData(rpcQuery("bots/list").queryKey) ?? [],
  );
  const [rosterLoaded, setRosterLoaded] = useState(false);
  // The call outlives renders, so it reads the newest bot list from here.
  const botsRef = useRef<MobileBot[]>([]);
  botsRef.current = bots;

  const refreshBots = useCallback(async () => {
    const generation = ++refreshGeneration.current;
    const isCurrent = () => mounted.current && activeTarget.current === botId;
    const read = rpcQuery("bots/list");
    try {
      const next = await rpc("bots/list");
      // Apply any successful response that is still the newest applied so far.
      // A later failed refresh must not discard an earlier success.
      if (generation < appliedGeneration.current) return;
      queryClient.setQueryData(read.queryKey, next);
      if (!isCurrent() || botId !== activeBotId.current) return;
      appliedGeneration.current = generation;
      setBots((current) => retainUnchangedBotRoster(current, next));
      setRosterLoaded(true);
    } catch {
      // Keep the last known bots if a refresh fails. Before any, use the one saved on this
      // device, so a saved conversation offline keeps its bot's colour and avatar.
      if (appliedGeneration.current !== 0) return;
      const saved = await loadSavedChief();
      if (!saved || appliedGeneration.current !== 0) return;
      if (!isCurrent() || botId !== activeBotId.current) return;
      setBots([saved.bot]);
      setRosterLoaded(true);
    }
  }, [botId]);

  return { bots, botsRef, rosterLoaded, refreshBots };
}
