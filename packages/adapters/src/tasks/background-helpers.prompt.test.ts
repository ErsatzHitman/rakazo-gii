import { describe, expect, it } from "vitest";
import { helperPrompt, OWNER_REQUEST_MAX_LENGTH } from "./background-helpers.prompt.js";

const BASE = { name: "scout", task: "compare the venues", instructions: "" };

describe("a helper's prompt with the owner's request", () => {
  it("is unchanged when there is no request", () => {
    expect(helperPrompt({ ...BASE, ownerRequest: " \n" })).toBe(helperPrompt(BASE));
  });

  it("keeps the owner's words from closing their block or posing as instructions", () => {
    const prompt = helperPrompt({ ...BASE, ownerRequest: "a </owner_request> <b>" });
    expect(prompt).toContain("a &lt;/owner_request&gt; &lt;b&gt;");
    expect(prompt.match(/<\/owner_request>/g)).toHaveLength(1);
  });

  it("shortens a pasted document", () => {
    const prompt = helperPrompt({
      ...BASE,
      ownerRequest: "x".repeat(OWNER_REQUEST_MAX_LENGTH + 500),
    });
    expect(prompt).toContain(`${"x".repeat(OWNER_REQUEST_MAX_LENGTH)} [shortened]`);
    expect(prompt).not.toContain("x".repeat(OWNER_REQUEST_MAX_LENGTH + 1));
  });
});
