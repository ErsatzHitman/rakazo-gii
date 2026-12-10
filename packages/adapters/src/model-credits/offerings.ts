import type { AgentUsage } from "@rakazo/adapter-kit";
export type ModelCreditOffering = {
  id: string;
  connectionId: string;
  provider: string;
  modelId: string;
  price: { input: number; output: number; cacheRead: number; cacheWrite: number };
};

/** Price measured buckets at the snapshotted customer tariff, never the upstream bill. */
export function offeringUsage(
  entry: ModelCreditOffering,
  usage: AgentUsage | null,
): AgentUsage | null {
  if (!usage) return null;
  const buckets = [
    [usage.inputTokens, entry.price.input],
    [usage.outputTokens, entry.price.output],
    [usage.cacheReadTokens, entry.price.cacheRead],
    [usage.cacheWriteTokens, entry.price.cacheWrite],
  ] as const;
  const known = buckets.every(
    ([count, rate]) =>
      rate === 0 || (typeof count === "number" && Number.isSafeInteger(count) && count >= 0),
  );
  const rejected =
    usage.costSource === "provider-rejection" ||
    usage.usageSource === "not-started" ||
    usage.usageSource === "provider-rejected";
  const cost = known
    ? buckets.reduce((sum, [count, rate]) => sum + (rate === 0 ? 0 : count! * rate), 0) / 1_000_000
    : null;
  return {
    ...usage,
    costUsd: rejected ? 0 : cost,
    costSource: rejected ? "provider-rejection" : known ? "deployment-tariff" : null,
    pricingVersion: `deployment-tariff:${entry.id}`,
    pricingSnapshot: {
      ...entry.price,
      creditOfferingId: entry.id,
      connectionId: entry.connectionId,
    },
  };
}
