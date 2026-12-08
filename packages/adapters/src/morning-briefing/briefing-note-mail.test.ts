import { describe, expect, it } from "vitest";
import { briefingNoteMail } from "./briefing-note-mail.js";
import type { BriefingNoteFacts } from "./morning-briefing.prompt.js";
import {
  briefingNote,
  briefingTaskText,
  MORNING_BRIEFING_PROMPT,
} from "./morning-briefing.prompt.js";

const facts = (ids: string[], more: boolean): BriefingNoteFacts => ({
  today: "2026-12-05",
  timeZone: "UTC",
  calendar: { status: "none", events: [] },
  mail: {
    status: "ok",
    unread: 0,
    more,
    messages: ids.map((id) => ({
      id,
      from: "Ana (ana@example.test)",
      subject: "Subject",
      preview: "Fake preview",
      receivedAt: "2026-12-05T06:00:00.000Z",
      unread: false,
      important: false,
      focused: true,
    })),
  },
});

describe("briefingNoteMail", () => {
  it("reads the handles and the more flag the model was shown", () => {
    const prompt =
      MORNING_BRIEFING_PROMPT + briefingTaskText(briefingNote(facts(["a1", "b2"], true)));
    expect(briefingNoteMail(prompt)).toEqual({ handles: new Set(["a1", "b2"]), more: true });
  });

  it("finds no mail in a prompt without a readable note", () => {
    expect(briefingNoteMail(MORNING_BRIEFING_PROMPT)).toBeUndefined();
    expect(
      briefingNoteMail(`${MORNING_BRIEFING_PROMPT}${briefingNote(facts([], false))}x`),
    ).toBeUndefined();
  });
});
