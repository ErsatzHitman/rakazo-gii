import { describe, expect, it } from "vitest";
import {
  chatDrawsDiagrams,
  connectedPluginsInstruction,
  taughtSkillsInstruction,
  userTurnInstructions,
} from "./run-instructions.prompt.js";

describe("connectedPluginsInstruction", () => {
  it("names each connected plugin and points at its own tools", () => {
    expect(
      connectedPluginsInstruction([
        { displayName: "Mail", connectorId: "apps", provider: "mail" },
        { displayName: "Code", connectorId: "apps", provider: "code" },
      ]),
    ).toBe(
      "Connected plugins: Mail (apps:mail), Code (apps:code). Find and run their actions with each plugin's own tools; a connector search only covers the sources it lists. Prefer those plugin tools over the computer browser or web search when reading app data (repos, releases, mail, calendar, and similar).",
    );
  });

  it("says so when nothing is connected", () => {
    expect(connectedPluginsInstruction([])).toBe("No plugins are connected yet.");
  });
});

describe("taughtSkillsInstruction", () => {
  it("lists each taught skill with when to use it", () => {
    expect(
      taughtSkillsInstruction([
        { name: "File expenses", whenToUse: "When a receipt arrives" },
        { name: "Book travel", whenToUse: "Book a trip" },
      ]),
    ).toBe(
      "Saved taught skills:\n- File expenses: When a receipt arrives\n- Book travel: Book a trip\nWhen the user asks to run a taught skill by name, follow that skill's playbook exactly. The full playbook is included in the user task when they invoke it.",
    );
  });

  it("adds nothing when no skill was taught", () => {
    expect(taughtSkillsInstruction([])).toBeUndefined();
  });
});

describe("the diagram clause", () => {
  const instructions = (
    drawsDiagrams: boolean,
    disabledBuiltinTools?: ReadonlySet<string>,
    interactiveUiOffered?: boolean,
  ) =>
    userTurnInstructions({
      botInstructions: "",
      groupContext: undefined,
      messagingContext: undefined,
      redactedMemoryContext: undefined,
      redactedScratchpadContext: undefined,
      hasHistoricalContext: false,
      computerInstruction: "",
      pageBrowserAllowed: true,
      workspaceInstruction: "",
      agentEnvironmentInstruction: undefined,
      botDirectory: undefined,
      pluginLine: undefined,
      agentSkillsLine: undefined,
      taughtSkillsLine: undefined,
      replyGuidance: "",
      chatDrawsDiagrams: drawsDiagrams,
      disabledBuiltinTools,
      interactiveUiOffered,
    }).join("\n");

  it("tells the model mermaid fences are drawn only where the app chat draws them", () => {
    expect(instructions(true)).toContain("tagged mermaid is drawn as a diagram");
    expect(instructions(false)).not.toContain("mermaid");
  });

  it("offers the chart fence only where the app chat draws it", () => {
    expect(instructions(true)).toContain("tagged chart is drawn as an interactive chart");
    expect(instructions(false)).not.toContain("tagged chart");
  });

  it("leaves render_plot to what a chart fence cannot draw, only where fences are drawn", () => {
    expect(instructions(true)).toContain("a chart fence cannot draw");
    expect(instructions(false)).toContain("bar, line, scatter");
  });

  it("drops the render_plot wording when the tool is disabled", () => {
    expect(instructions(true, new Set(["render_plot"]))).not.toContain("render_plot");
  });

  it("mentions show_ui only to a run that was offered it and has it turned on", () => {
    expect(instructions(true, undefined, true)).toContain("show_ui");
    expect(instructions(true)).not.toContain("show_ui");
    expect(instructions(true, new Set(["show_ui"]), true)).not.toContain("show_ui");
  });

  it("is withheld from messaging and team chat runs and from non-owner chats", () => {
    expect(chatDrawsDiagrams("user", false)).toBe(true);
    expect(chatDrawsDiagrams("follow_up", false)).toBe(true);
    expect(chatDrawsDiagrams("messaging", false)).toBe(false);
    expect(chatDrawsDiagrams("user", true)).toBe(false);
  });
});
