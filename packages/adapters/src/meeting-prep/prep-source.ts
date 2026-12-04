import { createHash } from "node:crypto";
import { readJsonColumn } from "@rakazo/db";
import * as z from "zod";

export const PREP_PREFIX = "prep:";

/** The calendar a preparation was read from: one connected app's one calendar. */
export type PrepCalendar = { connectorId: string; app: string; calendarId: string };

/** A calendar and the event on it; the facts fire time needs to read the event again. */
export type PrepSource = PrepCalendar & { eventId: string };

const digest = (value: string, length: number) =>
  createHash("sha256").update(value).digest("hex").slice(0, length);

/**
 * The key's first part. The app and connector identify the watch, not the connection, because a
 * reconnect changes the connection id while the watch is matched by connector and app.
 */
export const calendarKeyPrefix = (calendar: PrepCalendar) =>
  `${PREP_PREFIX}${digest(`${calendar.connectorId}\n${calendar.app.toLowerCase()}\n${calendar.calendarId}`, 12)}:`;

/** The key's last part, so an event id of any length or alphabet makes a key. */
export const eventKeyPart = (eventId: string) => digest(eventId, 32);

export const prepKey = (calendar: PrepCalendar, eventId: string) =>
  `${calendarKeyPrefix(calendar)}${eventKeyPart(eventId)}`;

export const isPrepKey = (taskKey: string | null | undefined): taskKey is string =>
  Boolean(taskKey?.startsWith(PREP_PREFIX));

/** What a preparation row keeps in its own `watchState`; no other reader touches that column for it. */
export const PrepStateSchema = z.object({
  prep: z.object({
    connectorId: z.string().min(1).max(200),
    app: z.string().min(1).max(200),
    calendarId: z.string().min(1).max(300),
    eventId: z.string().min(1).max(512),
  }),
});

export const prepState = (source: PrepSource) => ({ prep: source });

/** The source of a preparation row. Throws `JsonColumnMismatchError` when the column is not one. */
export function readPrepSource(row: { id: string; watchState: unknown }): PrepSource {
  return readJsonColumn(
    PrepStateSchema,
    row.watchState,
    { table: "routines", column: "watchState", id: row.id },
    "reject",
  ).prep;
}
