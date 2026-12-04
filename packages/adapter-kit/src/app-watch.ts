/**
 * What a connector provider reads to watch a connected app for new items: one read-only tool of
 * its own, called with fixed arguments on an interval by a change trigger.
 */
export interface AppWatchPreset {
  /** The provider's own name for the read-only tool. */
  tool: string;
  /** Fixed arguments. A string that is exactly `{{today}}`, `{{today+2d}}` or `{{today-7d}}` is a date. */
  args: Record<string, unknown>;
  /** Fields compared per item, the identity first. */
  track: string[];
  /** Minutes between checks, at least the change trigger's minimum. */
  everyMinutes: number;
}
