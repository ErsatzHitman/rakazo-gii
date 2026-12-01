import type { ThreadMessage } from "@rakazo/contracts";
import { blockText } from "../api/mobile-types";

export type SpecialistTranscriptTurn = { id: string; role: "user" | "bot"; text: string };

/** The messages of a specialist's own conversation that carry words; empty ones are left out. */
export function specialistTranscriptTurns(
  messages: readonly ThreadMessage[],
): SpecialistTranscriptTurn[] {
  return messages.flatMap((message) => {
    const text = blockText(message).trim();
    return text
      ? [
          {
            id: message.id,
            role: message.role === "user" ? ("user" as const) : ("bot" as const),
            text,
          },
        ]
      : [];
  });
}
