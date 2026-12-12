import { describe, expect, it } from "vitest";
import { agentConnectionTools } from "../../tools/builtin.tool-definition.js";
import {
  BUILTIN_AGENT_TOOL_NAMES,
  selectBuiltinToolsForRun,
  unavailableBuiltinToolReasons,
} from "./run-tool-selection.js";

const none: { name: string }[] = [];
const knownBuiltins = new Set([
  ...BUILTIN_AGENT_TOOL_NAMES,
  ...agentConnectionTools.map((tool) => tool.name),
]);

describe("unavailableBuiltinToolReasons", () => {
  it("explains a group thread's missing message_bot and points to handoff_to_bot", () => {
    const reasons = unavailableBuiltinToolReasons({ groupId: "g", trigger: "user" }, [
      { name: "handoff_to_bot" },
    ]);

    expect(reasons.message_bot).toBe(
      "message_bot is not available in group threads. Use handoff_to_bot with the group_id and the member's bot_id instead.",
    );
  });

  it("does not point to handoff_to_bot when the run was not offered it", () => {
    const reasons = unavailableBuiltinToolReasons({ groupId: "g", trigger: "user" }, none);

    expect(reasons.message_bot).toBe("message_bot is not available in group threads.");
  });

  it("explains a creation intro's missing tools and keeps ask_user and update_bot out of it", () => {
    const reasons = unavailableBuiltinToolReasons({ groupId: null, trigger: "created" }, none);

    expect(reasons.message_user).toBe(
      "message_user is not available until the user says what this bot is for. Use ask_user.",
    );
    expect(reasons).not.toHaveProperty("ask_user");
    expect(reasons).not.toHaveProperty("update_bot");
  });

  it("explains a background run's dropped messaging and media tools", () => {
    const reasons = unavailableBuiltinToolReasons({ groupId: null, trigger: "tickets" }, [
      { name: "ticket_comment" },
    ]);

    expect(reasons.message_bot).toBe(
      "message_bot is not available in a background run. Report through ticket_comment instead.",
    );
    expect(reasons.message_agent).toBe(
      "message_agent is not available in a background run. Report through ticket_comment instead.",
    );
    expect(reasons.generate_image).toBe(
      "generate_image is not available in a background run. Report through ticket_comment instead.",
    );
  });

  it("does not point to ticket_comment when the background run was not offered it", () => {
    const reasons = unavailableBuiltinToolReasons(
      { groupId: null, trigger: "tickets", disabledBuiltinTools: ["ticket_comment"] },
      none,
    );

    expect(reasons.message_bot).toBe("message_bot is not available in a background run.");
    expect(reasons.message_agent).toBe("message_agent is not available in a background run.");
    expect(reasons.ticket_comment).toBe("ticket_comment is turned off for this bot.");
  });

  it("explains routine-hidden schedule_update without masking disabled or offered tools", () => {
    const routineReasons = unavailableBuiltinToolReasons(
      { groupId: null, trigger: "routine" },
      none,
    );

    expect(routineReasons.schedule_update).toBe(
      "schedule_update is not available in routine runs.",
    );
    expect(routineReasons).not.toHaveProperty("schedule_create");
    expect(routineReasons).not.toHaveProperty("schedule_list");
    expect(routineReasons).not.toHaveProperty("schedule_cancel");

    const disabledInRoutine = unavailableBuiltinToolReasons(
      { groupId: null, trigger: "routine", disabledBuiltinTools: ["schedule_update"] },
      none,
    );
    expect(disabledInRoutine.schedule_update).toBe("schedule_update is turned off for this bot.");

    const offeredInRoutine = unavailableBuiltinToolReasons({ groupId: null, trigger: "routine" }, [
      { name: "schedule_update" },
    ]);
    expect(offeredInRoutine).not.toHaveProperty("schedule_update");
  });

  it("explains a tool the bot turned off", () => {
    const reasons = unavailableBuiltinToolReasons(
      { groupId: null, trigger: "user", disabledBuiltinTools: ["message_user"] },
      none,
    );

    expect(reasons.message_user).toBe("message_user is turned off for this bot.");
  });

  it("gives a creation intro's disabled tool the creation reason first", () => {
    const reasons = unavailableBuiltinToolReasons(
      { groupId: null, trigger: "created", disabledBuiltinTools: ["message_user"] },
      none,
    );

    expect(reasons.message_user).toBe(
      "message_user is not available until the user says what this bot is for. Use ask_user.",
    );
  });

  it("gives no reason to a tool that was offered", () => {
    const reasons = unavailableBuiltinToolReasons(
      { groupId: "g", trigger: "tickets", disabledBuiltinTools: ["message_user"] },
      [{ name: "message_bot" }, { name: "message_user" }],
    );

    expect(reasons).not.toHaveProperty("message_bot");
    expect(reasons).not.toHaveProperty("message_user");
  });

  it("gives no reason to a name that is not a built-in", () => {
    const reasons = unavailableBuiltinToolReasons(
      { groupId: "g", trigger: "tickets", disabledBuiltinTools: ["not_a_tool"] },
      none,
    );

    expect(reasons).not.toHaveProperty("not_a_tool");
    for (const name of Object.keys(reasons)) expect(knownBuiltins.has(name)).toBe(true);
  });
});

describe("selectBuiltinToolsForRun", () => {
  const shellFor = (graphicalToolsAllowed: boolean, pageBrowserAllowed: boolean) =>
    selectBuiltinToolsForRun({
      graphicalToolsAllowed,
      pageBrowserAllowed,
      groupId: null,
      trigger: "user",
      semanticMemoryEnabled: false,
      messagingChannelRun: false,
    }).find((tool) => tool.name === "shell")?.description;

  it("points the shell at a screen tool the run was offered", () => {
    expect(shellFor(true, true)).toContain("call computer_observe to open it");
    expect(shellFor(false, true)).toContain("call browser_snapshot,");
    expect(shellFor(false, false)).not.toContain("open a display");
  });

  describe("show_ui", () => {
    const offered = (options: {
      trigger: string;
      messagingChannelRun?: boolean;
      voiceCall?: boolean;
      followUpFromUser?: boolean;
    }) =>
      selectBuiltinToolsForRun({
        graphicalToolsAllowed: false,
        groupId: null,
        semanticMemoryEnabled: false,
        messagingChannelRun: false,
        ...options,
      }).some((tool) => tool.name === "show_ui");

    it("is offered where the owner is in the app chat", () => {
      expect(offered({ trigger: "user" })).toBe(true);
      expect(offered({ trigger: "follow_up", followUpFromUser: true })).toBe(true);
    });

    it.each([
      ["a routine", { trigger: "routine" }],
      ["a webhook", { trigger: "webhook" }],
      ["a background helper", { trigger: "helper" }],
      ["another bot's message", { trigger: "bot_message" }],
      ["a messaging channel", { trigger: "messaging" }],
      ["a message from a chat app member", { trigger: "user", messagingChannelRun: true }],
      ["a live voice call", { trigger: "user", voiceCall: true }],
      ["a follow-up a bot queued", { trigger: "follow_up", followUpFromUser: false }],
    ])("is not offered to %s", (_case, options) => {
      expect(offered(options)).toBe(false);
    });
  });
});

describe("the conversation log tools", () => {
  const offered = (extra: Partial<Parameters<typeof selectBuiltinToolsForRun>[0]> = {}) =>
    selectBuiltinToolsForRun({
      graphicalToolsAllowed: false,
      groupId: null,
      trigger: "user",
      semanticMemoryEnabled: false,
      messagingChannelRun: false,
      historyRetrievalEnabled: true,
      ...extra,
    }).map((tool) => tool.name);

  it("replace the history tools in a run that remembers its conversation as a view", () => {
    const names = offered({ optchat: true });
    expect(names).toEqual(expect.arrayContaining(["zoom", "date"]));
    expect(names).not.toContain("search_history");
    expect(names).not.toContain("read_history");
  });

  it("are not offered to a run that replays its history", () => {
    const names = offered();
    expect(names).toEqual(expect.arrayContaining(["search_history", "read_history"]));
    expect(names).not.toContain("zoom");
    expect(names).not.toContain("date");
  });

  it("never reach a bot's settings: no bot can switch them off", () => {
    expect(offered({ optchat: true, disabledBuiltinTools: ["zoom", "date"] })).toEqual(
      expect.arrayContaining(["zoom", "date"]),
    );
  });
});

describe("the office note tools", () => {
  const offered = (extra: Partial<Parameters<typeof selectBuiltinToolsForRun>[0]> = {}) =>
    selectBuiltinToolsForRun({
      graphicalToolsAllowed: false,
      groupId: null,
      trigger: "user",
      semanticMemoryEnabled: false,
      messagingChannelRun: false,
      ...extra,
    }).map((tool) => tool.name);
  const notes = ["look_up_notes", "update_notes"];

  it("are offered together only when the run may keep notes", () => {
    expect(offered()).not.toEqual(expect.arrayContaining(notes));
    expect(offered({ officeNotes: true })).toEqual(expect.arrayContaining(notes));
  });

  it("offers an authorized specialist the lookup without the ability to edit notes", () => {
    const tools = offered({ trigger: "helper", officeNotes: true });
    expect(tools.filter((name) => notes.includes(name))).toEqual(["look_up_notes"]);
  });

  it("go away together when either is turned off, and never reach a chat-app member", () => {
    for (const disabledBuiltinTools of [["update_notes"], ["look_up_notes"]])
      for (const name of notes)
        expect(offered({ officeNotes: true, disabledBuiltinTools })).not.toContain(name);
    expect(offered({ officeNotes: true, messagingChannelRun: true })).not.toContain("update_notes");
  });

  it("offers record_mail_tasks only to a briefing run that may keep notes", () => {
    expect(offered({ officeNotes: true })).not.toContain("record_mail_tasks");
    expect(offered({ mailTasks: true })).not.toContain("record_mail_tasks");
    expect(offered({ officeNotes: true, mailTasks: true })).toContain("record_mail_tasks");
    expect(
      offered({ officeNotes: true, mailTasks: true, disabledBuiltinTools: ["update_notes"] }),
    ).not.toContain("record_mail_tasks");
  });

  it("blames the switch for the other notes tool too, not the Space", () => {
    const reasons = unavailableBuiltinToolReasons(
      { groupId: null, trigger: "user", disabledBuiltinTools: ["update_notes"] },
      none,
    );
    expect(reasons.look_up_notes).toBe("look_up_notes is turned off for this bot.");
  });
});

describe("the helper's outcome tool", () => {
  const offered = (trigger: string) =>
    selectBuiltinToolsForRun({
      graphicalToolsAllowed: false,
      groupId: null,
      trigger,
      semanticMemoryEnabled: false,
      messagingChannelRun: false,
    }).map((tool) => tool.name);

  it("is offered to a background helper and to no other run", () => {
    expect(offered("helper")).toContain("report_outcome");
    expect(offered("user")).not.toContain("report_outcome");
    expect(offered("routine")).not.toContain("report_outcome");
  });

  it("lets a helper check schedules without starting or changing future work", () => {
    expect(
      offered("helper").filter((name) => name.startsWith("schedule_") || name === "wake"),
    ).toEqual(["schedule_list"]);
  });

  it("only lets an eligible specialist find and start other specialists", () => {
    const delegated = selectBuiltinToolsForRun({
      graphicalToolsAllowed: false,
      groupId: null,
      trigger: "helper",
      helperDelegation: true,
      semanticMemoryEnabled: false,
      messagingChannelRun: false,
    }).map((tool) => tool.name);
    expect(delegated).toEqual(expect.arrayContaining(["run_subagent", "find_specialist"]));
    expect(delegated).not.toContain("create_specialist");
    expect(offered("helper")).not.toContain("run_subagent");
  });
});
