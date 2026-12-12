import { JsonColumnMismatchError } from "@rakazo/db";
import { describe, expect, it } from "vitest";
import { narrowRunTools, runToolScope, scopeIs } from "./specialist-run-tools.js";

const names = (tools: readonly { name: string }[]) => tools.map((tool) => tool.name);
const offered = [
  "shell",
  "read_file",
  "write_file",
  "web_search",
  "skill_create",
  "ask_user",
  "zoom",
  "mcp__linear__list_issues",
].map((name) => ({ name }));

describe("a specialist's tool scope", () => {
  it("leaves every tool alone without a scope", () => {
    expect(names(narrowRunTools(offered, null))).toEqual(names(offered));
  });

  it("keeps the tools it names, the ones in a named area and the one a specialist always needs", () => {
    expect(names(narrowRunTools(offered, ["web", "write_file"]))).toEqual([
      "write_file",
      "web_search",
      "ask_user",
    ]);
    expect(names(narrowRunTools(offered, ["apps", "files"]))).toEqual([
      "read_file",
      "write_file",
      "ask_user",
      "mcp__linear__list_issues",
    ]);
  });

  it("drops the question tool from a scoped run nobody is there to answer", () => {
    expect(names(narrowRunTools(offered, ["web"], { unattended: true }))).toEqual(["web_search"]);
  });

  it("never adds a tool the helper was not given", () => {
    expect(names(narrowRunTools(offered.slice(0, 2), ["shell", "send_email", "web"]))).toEqual([
      "shell",
    ]);
  });

  it("limits connector_reads to declared reads with a matching operation, even under an alias", () => {
    const tools = [
      { name: "drive_search_files", readOnly: true },
      { name: "read_file", readOnly: true },
      { name: "mail_search", readOnly: false },
      { name: "connector_reads", readOnly: false },
      {
        name: "mail_list",
        readOnly: true,
        route: { connectorId: "mail", connectionId: "account", toolName: "send_message" },
      },
      {
        name: "events_list",
        readOnly: true,
        batch: { items: "jobs", action: "op", arguments: "args" },
      },
    ];
    expect(names(narrowRunTools(tools, ["connector_reads"]))).toEqual(["drive_search_files"]);
  });

  it("refuses a stored scope it cannot read instead of widening it", () => {
    expect(runToolScope({ id: "run", specialistToolScope: ["web"] })).toEqual(["web"]);
    expect(runToolScope({ id: "run", specialistToolScope: null })).toBeNull();
    expect(() => runToolScope({ id: "run", specialistToolScope: { web: true } })).toThrow(
      JsonColumnMismatchError,
    );
  });

  it("keeps only the named extra tools a run was already offered, beside its scope", () => {
    const tools = [...offered, { name: "run_subagent" }];
    expect(
      names(narrowRunTools(tools, ["web"], { unattended: true, alwaysKeep: ["run_subagent"] })),
    ).toEqual(["web_search", "run_subagent"]);
    expect(
      names(narrowRunTools(offered, ["web"], { unattended: true, alwaysKeep: ["run_subagent"] })),
    ).toEqual(["web_search"]);
  });

  it("matches a scope exactly, in any order, and never a damaged one", () => {
    const run = (specialistToolScope: unknown) => ({ id: "run", specialistToolScope });
    expect(scopeIs(run(["b", "a"]), ["a", "b"])).toBe(true);
    expect(scopeIs(run(["a", "b", "c"]), ["a", "b"])).toBe(false);
    expect(scopeIs(run(null), ["a"])).toBe(false);
    expect(scopeIs(run({ a: true }), ["a"])).toBe(false);
  });
});
