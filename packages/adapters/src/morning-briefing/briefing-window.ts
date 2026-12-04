import { instantOfWallTime, validTimezoneOrUtc, wallTime } from "@rakazo/core";

const DAY_MS = 86_400_000;

export type LocalDay = {
  /** `YYYY-MM-DD` in the zone. */
  today: string;
  /** Local midnight that starts the day. */
  from: Date;
  /** Local midnight that ends it; a day that clocks change is 23 or 25 hours long. */
  to: Date;
};

/** The day `instant` falls in on the wall clock of `zone`. */
export function localDay(instant: Date, zone: string): LocalDay {
  const timeZone = validTimezoneOrUtc(zone);
  const wall = wallTime(instant.getTime(), timeZone);
  const startWall = Math.floor(wall / DAY_MS) * DAY_MS;
  return {
    today: new Date(startWall).toISOString().slice(0, 10),
    from: new Date(instantOfWallTime(startWall, timeZone)),
    to: new Date(instantOfWallTime(startWall + DAY_MS, timeZone)),
  };
}
