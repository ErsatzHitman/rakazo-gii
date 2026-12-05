/**
 * What the owner reads when no briefing came. It uses only the meeting's time, never event or
 * mail text, so it is safe to write whatever the run did.
 */
export function prepFallbackText(start: Date, timeZone: string): string {
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  }).format(start);
  return `Your ${time} meeting starts soon. I could not prepare notes.`;
}

/** The start of the reminder nonce of one preparation; each firing adds the time it was claimed. */
export const prepFallbackNonce = (routineId: string) => `prep-fallback:${routineId}`;
