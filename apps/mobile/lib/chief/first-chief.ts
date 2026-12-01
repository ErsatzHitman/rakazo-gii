import { isRetryableError } from "@rakazo/core";

type Navigation = { current: { bots: readonly unknown[] }; spaces: readonly unknown[] };

/** Each Space's answer this launch, so an empty Space asks once and a reload joins the asking. */
const asked = new Map<string, Promise<string | null>>();

/**
 * Every Space has its Chief of Staff, which the server makes when it lists the Space. A list
 * without one is a server that has not made it yet, so the app asks for it by name.
 */
export function needsChief(navigation: Navigation): boolean {
  return navigation.current.bots.length === 0 && navigation.spaces.length > 0;
}

/**
 * Asks once per session, server and Space, again after a failure that may pass. Resolves to the
 * Chief of Staff the server made or found, or null when it made none or refused.
 */
export function askChief(
  key: string,
  request: () => Promise<{ botId: string | null }>,
): Promise<string | null> {
  const known = asked.get(key);
  if (known) return known;
  const answer = request().then(
    (result) => result.botId,
    (error: unknown) => {
      if (isRetryableError(error)) asked.delete(key);
      return null;
    },
  );
  asked.set(key, answer);
  return answer;
}

/** Tests only. */
export function forgetChiefRequests() {
  asked.clear();
}
