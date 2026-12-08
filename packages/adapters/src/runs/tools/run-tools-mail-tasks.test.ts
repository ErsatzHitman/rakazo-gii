import { describe, expect, it, vi } from "vitest";
import { OFFICE_NOTES_UNAVAILABLE } from "../../office-notes/office-notes.prompt.js";
import { refusalCode } from "../turn/tool-refusal.js";
import { mailTaskHandlers } from "./run-tools-mail-tasks.js";

function call(args: unknown, ctx: Record<string, unknown>) {
  return mailTaskHandlers.record_mail_tasks!(
    ctx as never,
    { name: "record_mail_tasks", args, finish: async (result: unknown) => result } as never,
  );
}

describe("record_mail_tasks", () => {
  it("refuses a call the run was not offered the tool for, without reading any mail", async () => {
    const managed = vi.fn();
    const result = await call(
      { messages: [{ id: "a", tasks: [] }] },
      {
        deps: { officeNotesKey: "key", connectors: { managed } },
        run: { id: "run" },
        bot: { id: "bot", disabledBuiltinTools: [] },
        thread: {},
        tools: { offered: [{ name: "look_up_notes" }] },
      },
    );
    expect(result).toEqual({ error: OFFICE_NOTES_UNAVAILABLE });
    expect(refusalCode(result)).toBe("notes_unavailable");
    expect(managed).not.toHaveBeenCalled();
  });

  it("names the field of a call it cannot read", async () => {
    const result = await call(
      { messages: [{ id: "a", tasks: [{ what: "x", kind: "other", due: "soon" }] }] },
      {},
    );
    expect(result).toEqual({ error: expect.stringContaining("messages.0.tasks.0.due") });
  });
});
