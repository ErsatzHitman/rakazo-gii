import type { ModelCatalogEntry } from "@rakazo/contracts";
import {
  openRouterDecisionModel,
  openRouterMicrosoftDecisionModel,
} from "../providers/decision/openrouter/decision-model.js";
import { typesafeDecisionModel } from "../providers/decision/typesafe/decision-model.js";
import type { DecisionCalibration, DecisionModelDescriptor } from "./model-descriptor.js";

const models: readonly DecisionModelDescriptor[] = [
  openRouterDecisionModel,
  openRouterMicrosoftDecisionModel,
  typesafeDecisionModel,
];

export function decisionModel(provider: string, id: string) {
  return models.find(
    (model) => model.provider === provider && (model.id === id || model.aliases?.includes(id)),
  );
}
export function decisionModelCatalog(): ModelCatalogEntry[] {
  return models.flatMap((model) =>
    model.catalog
      ? [
          {
            ...model.catalog,
            ...(model.dataRetentionControl ? { dataRetentionControl: true as const } : {}),
          },
        ]
      : [],
  );
}

/** Only a single explicitly designated, configured default can supply included checks. */
export function includedDecisionModel(env: NodeJS.ProcessEnv = process.env) {
  const defaults = models.filter((model) => model.includedByDefault && model.deploymentApiKey(env));
  return defaults.length === 1 ? defaults[0] : undefined;
}

export function decisionInputCost(
  pricing: Pick<DecisionModelDescriptor, "inputUsdPerMillion">,
  tokens: number,
) {
  return (tokens * pricing.inputUsdPerMillion) / 1_000_000;
}

/** Each scale's confidence for a chosen answer of probability p; a new scale must add its own. */
const confidenceAt: Record<DecisionCalibration["confidenceScale"], (p: number) => number> = {
  linear: (p) => 2 * p - 1,
};

export function confidenceFromProbability(calibration: DecisionCalibration, p: number): number {
  // Rounded so a model reporting exactly the floor (0.32 for p 0.66) is not lost to float error.
  return Math.round(confidenceAt[calibration.confidenceScale](p) * 1e9) / 1e9;
}

/**
 * A general chat model asked for its odds in JSON, not one trained to state them, so it must be
 * surer than the purpose-built decision models above before an answer counts.
 */
export const CHAT_MODEL_CALIBRATION: DecisionCalibration = {
  confidenceScale: "linear",
  minPassProbability: 0.8,
};

/** The model's own confidence that matches its pass probability floor, so the gate compares like with like. */
export function passConfidenceFloor(calibration: DecisionCalibration): number {
  return confidenceFromProbability(calibration, calibration.minPassProbability);
}
