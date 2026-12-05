/** Scopes a routine read to the owner's own routines, leaving out work the assistant scheduled for itself. */
export const USER_ROUTINES = { taskKey: null } as const;

/** The `builtin` of the one routine per owner and assistant that the morning briefing switch manages. */
export const MORNING_BRIEFING = "morning_briefing";
