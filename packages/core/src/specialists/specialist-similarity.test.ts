import { describe, expect, it } from "vitest";
import {
  narrowToolsToScope,
  normalizeSpecialistName,
  rankSimilarSpecialists,
  rankSpecialistsForQuery,
  specialistNameKey,
} from "../index.js";

const profiles = [
  { name: "Research analyst", description: "Reads sources and writes a cited research brief" },
  { name: "Inbox triage", description: "Sorts incoming email and drafts short replies" },
  { name: "Brief writer", description: "Turns notes into a short cited brief" },
];

describe("specialist names", () => {
  it("compares names ignoring case and extra spaces", () => {
    expect(normalizeSpecialistName("  Research   Analyst ")).toBe("Research Analyst");
    expect(specialistNameKey("  Research   Analyst ")).toBe(specialistNameKey("research analyst"));
  });
});

describe("rankSimilarSpecialists", () => {
  it("lists overlapping profiles best first and leaves out unrelated ones", () => {
    const ranked = rankSimilarSpecialists(
      { name: "Brief research analyst", description: "Writes a cited research brief" },
      profiles,
    );
    expect(ranked.map((entry) => entry.profile.name)).toEqual(["Research analyst"]);
    expect(ranked[0]?.score).toBeGreaterThan(0.34);
  });

  it("breaks ties by name", () => {
    const twins = [
      { name: "Beta helper", description: "Summarizes contracts" },
      { name: "Alpha helper", description: "Summarizes contracts" },
    ];
    const ranked = rankSimilarSpecialists(
      { name: "Contracts", description: "Summarizes contracts" },
      twins,
    );
    expect(ranked.map((entry) => entry.profile.name)).toEqual(["Alpha helper", "Beta helper"]);
  });
});

describe("rankSpecialistsForQuery", () => {
  it("ranks by how much of the query a profile covers, name words counting more", () => {
    const ranked = rankSpecialistsForQuery("research brief", profiles);
    expect(ranked.map((entry) => entry.profile.name)).toEqual(["Research analyst", "Brief writer"]);
  });

  it("finds nothing for a query with no usable words", () => {
    expect(rankSpecialistsForQuery("a to of", profiles)).toEqual([]);
  });
});

describe("narrowToolsToScope", () => {
  const tools = [
    { name: "web_search" },
    { name: "web_fetch" },
    { name: "send_email" },
    { name: "ask_user" },
  ];

  it("keeps the helper's tools when there is no scope", () => {
    expect(narrowToolsToScope(tools, null)).toEqual(tools);
  });

  it("keeps tools named by the scope or by an area, plus the always-kept ones", () => {
    const areas = [{ name: "web", includes: (name: string) => name.startsWith("web_") }];
    expect(narrowToolsToScope(tools, ["web"], areas).map((tool) => tool.name)).toEqual([
      "web_search",
      "web_fetch",
      "ask_user",
    ]);
    expect(narrowToolsToScope(tools, ["SEND_EMAIL"]).map((tool) => tool.name)).toEqual([
      "send_email",
      "ask_user",
    ]);
  });

  it("keeps the tool a helper records its outcome with", () => {
    expect(
      narrowToolsToScope([{ name: "web_search" }, { name: "report_outcome" }], ["send_email"]).map(
        (tool) => tool.name,
      ),
    ).toEqual(["report_outcome"]);
  });

  it("never adds a tool the helper does not have", () => {
    expect(
      narrowToolsToScope([{ name: "ask_user" }], ["send_email"]).map((tool) => tool.name),
    ).toEqual(["ask_user"]);
  });
});
