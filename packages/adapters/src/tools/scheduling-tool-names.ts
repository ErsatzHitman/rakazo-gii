import { SCHEDULE_TOOL_NAMES } from "./schedule-tools.js";

/** Tools that set up later work: refused in channel runs and after an outside message. */
export const SCHEDULING_TOOL_NAMES: ReadonlySet<string> = new Set([...SCHEDULE_TOOL_NAMES, "wake"]);
