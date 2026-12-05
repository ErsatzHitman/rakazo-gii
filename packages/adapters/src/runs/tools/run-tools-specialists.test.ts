import { describe, expect, it } from "vitest";
import { SUBAGENT_DELEGATION_UNAVAILABLE } from "../../tasks/background-helpers.prompt.js";
import { specialistTools } from "./run-tools-specialists.js";

describe("saved specialists in a scheduled run", () => {
  const call = (args: Record<string, unknown>) => ({
    args,
    finish: async (result: unknown) => result,
  });

  it.each(["create_specialist", "update_specialist", "retire_specialist"] as const)(
    "refuses %s even if its model emits it, as the tool is never offered there",
    async (name) => {
      const ctx = { run: { trigger: "routine", clientNonce: null } };
      await expect(specialistTools[name]!(ctx as never, call({}) as never)).resolves.toEqual({
        error: SUBAGENT_DELEGATION_UNAVAILABLE,
      });
    },
  );
});
