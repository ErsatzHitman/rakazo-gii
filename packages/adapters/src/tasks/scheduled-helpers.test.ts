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
import {
  SCHEDULED_DELEGATION_TOOLS,
  scheduledHelperToolScope,
  scheduledToolRules,
} from "./scheduled-helpers.js";

const SCHEDULED_RESULT = "helper-result:scheduled:helper";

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

  it("still lets the helper record its outcome, which its parent was never offered, and nothing wider", () => {
    const helperTools = [
      { name: "recall_memory" },
      { name: "web_fetch" },
      { name: "write_file" },
      { name: "report_outcome" },
      { name: "ask_user" },
    ];
    const scope = scheduledHelperToolScope([{ name: "recall_memory" }], null);
    expect(
      narrowRunTools(helperTools, scope, { unattended: true }).map((tool) => tool.name),
    ).toEqual(["recall_memory", "report_outcome"]);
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

  it("revokes a scheduled read when rediscovery changes the operation into a write", () => {
    const run = { trigger: "helper", clientNonce: "background-helper:scheduled:assigned:one" };
    const scope = ["mail_search"];
    const current = [{ name: "mail_search", readOnly: false }, { name: "report_outcome" }];
    expect(narrowRunTools(current, scope, scheduledToolRules(run, scope))).toEqual([
      { name: "report_outcome" },
    ]);
  });

  it("rechecks external reads on nested execution while keeping authorized local work", () => {
    const run = { trigger: "helper", clientNonce: "nested-helper:one" };
    const scope = ["drive_search", "write_file"];
    const current = [{ name: "drive_search", readOnly: false }, { name: "write_file" }];
    expect(narrowRunTools(current, scope, scheduledToolRules(run, scope))).toEqual([
      { name: "write_file" },
    ]);
  });

  it("does not expand a nested specialist's concrete tool name as a profile area", () => {
    const run = { trigger: "helper", clientNonce: "nested-helper:one" };
    const scope = ["files", "read_file"];
    const current = [{ name: "read_file" }, { name: "write_file" }];
    expect(narrowRunTools(current, scope, scheduledToolRules(run, scope))).toEqual([
      { name: "read_file" },
    ]);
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

  it("still recognizes a briefing stored with the scope from before it recorded mail tasks", () => {
    const previous = ["recall_memory", "reflect_memory", "look_up_notes", "scratchpad_list"];
    expect(isBriefingRun(stored(previous))).toBe(true);
    expect(
      isOwnerOnlyRun({
        ...stored(previous),
        trigger: "helper_result",
        clientNonce: SCHEDULED_RESULT,
      }),
    ).toBe(true);
  });

  it("keeps earlier preparation reports private without adding new reads to the saved scope", () => {
    const previous = [
      "recall_memory",
      "reflect_memory",
      "search_history",
      "read_history",
      "scratchpad_list",
      "look_up_notes",
    ];
    expect(
      isOwnerOnlyRun({
        ...stored(previous),
        trigger: "helper_result",
        clientNonce: SCHEDULED_RESULT,
      }),
    ).toBe(true);
  });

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
  it("requires the Chief to present an assigned specialist's only report", () => {
    const assigned = { clientNonce: "helper-result:scheduled:assigned:helper" };
    expect(runAllowsSilentEmpty("helper_result", assigned)).toBe(false);
    expect(runReplyGuidance("helper_result", "chat", assigned)).not.toContain("NO_RESPONSE");
  });
  it("may stay silent, unlike the report of a chat helper", () => {
    const scheduled = { clientNonce: SCHEDULED_RESULT };
    expect(runAllowsSilentEmpty("helper_result", scheduled)).toBe(true);
    expect(runReplyGuidance("helper_result", "chat", scheduled)).toBe(
      SCHEDULED_RESULT_REPLY_GUIDANCE,
    );
    expect(runAllowsSilentEmpty("helper_result", { clientNonce: "helper-result:h" })).toBe(false);
  });
});
