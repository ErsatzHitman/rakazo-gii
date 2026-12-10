import { describe, expect, it } from "vitest";
import { offeringUsage } from "./offerings.js";

const entry = {
  id: "offering-a",
  connectionId: "connection-a",
  provider: "provider-a",
  modelId: "model-a",
  price: { input: 1, output: 4, cacheRead: 0.1, cacheWrite: 2 },
};
describe("legacy tariff reconciliation", () => {
  it("charges measured tokens at the customer tariff even when the upstream bill is free", () => {
    expect(
      offeringUsage(entry, {
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: 0,
        costSource: "provider-reported",
      }),
    ).toMatchObject({ costUsd: 5, costSource: "deployment-tariff" });
  });
  it("retains unknown usage and preserves the tariff for recovery", () => {
    expect(
      offeringUsage(entry, { inputTokens: null, outputTokens: null, costUsd: null }),
    ).toMatchObject({
      costUsd: null,
      pricingSnapshot: { connectionId: entry.connectionId },
    });
    expect(offeringUsage(entry, { inputTokens: 10, outputTokens: null, costUsd: 0 })).toMatchObject(
      { costUsd: null },
    );
  });
});

it("prices only measured buckets with nonzero customer rates", () => {
  const usage = { inputTokens: 1000000, outputTokens: 1000000, costUsd: 0 };
  expect(
    offeringUsage({ ...entry, price: { ...entry.price, cacheRead: 0, cacheWrite: 0 } }, usage),
  ).toMatchObject({ costUsd: 5 });
  expect(offeringUsage(entry, usage)).toMatchObject({ costUsd: null });
});
