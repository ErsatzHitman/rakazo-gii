import { isScheduledLineage } from "@rakazo/core";
import { describe, expect, it } from "vitest";
import { isOwnerOnlyRun, isPrepRun, PREP_TOOL_SCOPE } from "../meeting-prep/prep-delivery.js";
import { BRIEFING_TOOL_SCOPE, isBriefingRun } from "../morning-briefing/briefing-run.js";
import {
  runAllowsSilentEmpty,
  runReplyGuidance,
  SCHEDULED_RESULT_REPLY_GUIDANCE,
} from "../runs/assembly/run-replies.prompt.js";
import { READ_ONLY_AGENT_TOOLS, SUBAGENT_HIDDEN_TOOLS } from "../runs/tools/run-tool-selection.js";
import { narrowRunTools } from "../specialists/specialist-run-tools.js";
import { builtinAgentTools } from "../tools/builtin.tool-definition.js";
import { backgroundHelpersAllowed } from "./background-helpers.js";
import { SCHEDULED_DELEGATION_TOOLS, scheduledHelperToolScope } from "./scheduled-helpers.js";

const SCHEDULED_HELPER = "background-helper:scheduled:effect";
const SCHEDULED_RESULT = "helper-result:scheduled:helper";

describe("who may delegate", () => {
  it.each([
    ["a routine", { trigger: "routine" }, true],
    ["a user turn", { trigger: "user" }, true],
    [
      "the report of a chat helper",
      { trigger: "helper_result", clientNonce: "helper-result:h" },
      true,
    ],
    ["a webhook", { trigger: "webhook" }, false],
    ["a ticket", { trigger: "tickets" }, false],
    ["another bot", { trigger: "bot_message" }, false],
    ["a new bot's intro", { trigger: "created" }, false],
    ["a helper", { trigger: "helper" }, false],
    ["a helper of a scheduled run", { trigger: "helper", clientNonce: SCHEDULED_HELPER }, false],
    [
      "the report of a scheduled run's helper",
      { trigger: "helper_result", clientNonce: SCHEDULED_RESULT },
      false,
    ],
  ])("%s: %s", (_label, run, allowed) => {
    expect(backgroundHelpersAllowed(run)).toBe(allowed);
  });

  it("marks the lineage by nonce alone", () => {
    expect(isScheduledLineage({ clientNonce: SCHEDULED_HELPER })).toBe(true);
    expect(isScheduledLineage({ clientNonce: "background-helper:effect" })).toBe(false);
    expect(isScheduledLineage({ clientNonce: null })).toBe(false);
  });
});

describe("what a scheduled run's helper may use", () => {
  // Everything the product has, as a parent offering write tools would be.
  const everything = builtinAgentTools.map((tool) => ({ name: tool.name }));

  it("is read-only and one level deep whatever the parent was offered", () => {
    const scope = scheduledHelperToolScope(everything, null);
    expect(scope.length).toBeGreaterThan(0);
    for (const name of scope) {
      expect(READ_ONLY_AGENT_TOOLS.has(name)).toBe(true);
      expect(SUBAGENT_HIDDEN_TOOLS.has(name)).toBe(false);
      expect(name).not.toBe("ask_user");
    }
    expect(scope).not.toContain("send_email");
    expect(scope).not.toContain("schedule_create");
    expect(scope).not.toContain("write_file");
  });

  it("is a subset of what the parent was offered, and of a specialist's own scope", () => {
    const offered = [{ name: "recall_memory" }, { name: "web_fetch" }, { name: "write_file" }];
    expect(scheduledHelperToolScope(offered, null)).toEqual(["recall_memory", "web_fetch"]);
    expect(scheduledHelperToolScope(offered, ["web", "write_file", "send_email"])).toEqual([
      "web_fetch",
    ]);
    expect(scheduledHelperToolScope([], null)).toEqual([]);
  });

  it("keeps a connector tool only when it declares a read and its name agrees", () => {
    const offered = [
      { name: "mail_search_threads", readOnly: true },
      { name: "mail_search_threads_and_delete", readOnly: true },
      { name: "mail_send_message", readOnly: true },
      { name: "mail_get_thread" },
      { name: "mail_list_threads", readOnly: false },
    ];
    expect(scheduledHelperToolScope(offered, null)).toEqual(["mail_search_threads"]);
  });
});

describe("a scheduled run's recognized scope", () => {
  const offered = [
    ...BRIEFING_TOOL_SCOPE.map((name) => ({ name })),
    ...PREP_TOOL_SCOPE.map((name) => ({ name })),
    { name: "ask_user" },
    { name: "run_subagent" },
    { name: "find_specialist" },
    { name: "create_specialist" },
    { name: "web_fetch" },
  ];
  const stored = (scope: readonly string[]) => ({
    id: "run",
    trigger: "routine",
    routineId: "routine",
    specialistToolScope: [...scope],
  });

  it.each([
    ["briefing", BRIEFING_TOOL_SCOPE, isBriefingRun],
    ["preparation", PREP_TOOL_SCOPE, isPrepRun],
  ])(
    "keeps a %s run recognized and adds only the two delegation tools",
    (_label, scope, detect) => {
      expect(detect(stored(scope))).toBe(true);
      const tools = narrowRunTools(offered, scope, {
        unattended: true,
        alwaysKeep: SCHEDULED_DELEGATION_TOOLS,
      }).map((tool) => tool.name);
      expect(new Set(tools)).toEqual(new Set([...scope, "run_subagent", "find_specialist"]));
    },
  );

  it("keeps the follow-up of a briefing or preparation owner-only, and a chat one not", () => {
    const report = (specialistToolScope: unknown, clientNonce: string) => ({
      id: "run",
      trigger: "helper_result",
      routineId: null,
      specialistToolScope,
      clientNonce,
    });
    expect(isOwnerOnlyRun(report([...BRIEFING_TOOL_SCOPE], SCHEDULED_RESULT))).toBe(true);
    expect(isOwnerOnlyRun(report([...PREP_TOOL_SCOPE], SCHEDULED_RESULT))).toBe(true);
    expect(isBriefingRun(report([...BRIEFING_TOOL_SCOPE], SCHEDULED_RESULT))).toBe(false);
    expect(isOwnerOnlyRun(report(null, SCHEDULED_RESULT))).toBe(false);
    expect(isOwnerOnlyRun(report([...BRIEFING_TOOL_SCOPE], "helper-result:chat"))).toBe(false);
  });
});

describe("the follow-up with a scheduled helper's report", () => {
  it("may stay silent, unlike the report of a chat helper", () => {
    const scheduled = { clientNonce: SCHEDULED_RESULT };
    expect(runAllowsSilentEmpty("helper_result", scheduled)).toBe(true);
    expect(runReplyGuidance("helper_result", "chat", scheduled)).toBe(
      SCHEDULED_RESULT_REPLY_GUIDANCE,
    );
    expect(runAllowsSilentEmpty("helper_result", { clientNonce: "helper-result:h" })).toBe(false);
  });
});
