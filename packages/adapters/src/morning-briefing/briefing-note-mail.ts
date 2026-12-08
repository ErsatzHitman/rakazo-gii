import { z } from "zod";
import { BRIEFING_NOTE_START } from "./morning-briefing.prompt.js";

const NoteMail = z.object({
  mail: z.object({ messages: z.array(z.object({ id: z.string() })), more: z.boolean() }),
});

/**
 * The mail the briefing note shows the model: the handles of its messages, and whether older mail
 * in the window was left out. Undefined when the prompt holds no readable note.
 */
export function briefingNoteMail(
  prompt: string,
): { handles: ReadonlySet<string>; more: boolean } | undefined {
  const start = prompt.indexOf(BRIEFING_NOTE_START);
  if (start === -1) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(prompt.slice(start + BRIEFING_NOTE_START.length));
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const note = NoteMail.safeParse(json);
  if (!note.success) return undefined;
  return {
    handles: new Set(note.data.mail.messages.map((message) => message.id)),
    more: note.data.mail.more,
  };
}
