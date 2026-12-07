import { useState } from "react";
import { useEventListener } from "../../../lib/use-event-listener";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/** Whether the orb should stand still: the person asked for less motion, or the page is hidden. */
export function useOrbMotion(): { reduced: boolean; hidden: boolean } {
  const [query] = useState(() =>
    typeof window.matchMedia === "function" ? window.matchMedia(REDUCED_MOTION) : null,
  );
  const [reduced, setReduced] = useState(query?.matches ?? false);
  const [hidden, setHidden] = useState(() => document.visibilityState === "hidden");
  useEventListener(query, "change", (event) => setReduced(event.matches));
  useEventListener(document, "visibilitychange", () =>
    setHidden(document.visibilityState === "hidden"),
  );
  return { reduced, hidden };
}
