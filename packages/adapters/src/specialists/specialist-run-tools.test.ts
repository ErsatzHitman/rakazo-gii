import { JsonColumnMismatchError } from "@rakazo/db";
import { describe, expect, it } from "vitest";
import { narrowRunTools, runToolScope } from "./specialist-run-tools.js";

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

  it("refuses a stored scope it cannot read instead of widening it", () => {
    expect(runToolScope({ id: "run", specialistToolScope: ["web"] })).toEqual(["web"]);
    expect(runToolScope({ id: "run", specialistToolScope: null })).toBeNull();
    expect(() => runToolScope({ id: "run", specialistToolScope: { web: true } })).toThrow(
      JsonColumnMismatchError,
    );
  });
});
