import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { afterEach, expect, it, vi } from "vitest";
import { CHAT_MODEL_CALIBRATION } from "../../approvals/decision-models.js";
import { withModelRoles } from "../../models/model-roles.test-support.js";
import type * as ModelSelection from "../../models/model-selection.js";
import type { RunContext } from "../assembly/run-context.js";
import type * as RunModel from "../turn/run-model.js";
import { mailTaskChecker } from "./run-mail-task-checker.js";

afterEach(() => vi.unstubAllEnvs());

vi.mock("../../models/model-selection.js", async (importOriginal) => ({
  ...(await importOriginal<typeof ModelSelection>()),
  findConnectedModelCredential: vi.fn(async () => ({ id: "fixture-credential" })),
  hasHostedModelCredits: vi.fn(async () => false),
}));
vi.mock("../turn/run-model.js", async (importOriginal) => ({
  ...(await importOriginal<typeof RunModel>()),
  resolveModelKey: vi.fn(async () => ({ apiKey: "fixture-model-key" })),
}));

function context(run = vi.fn()) {
  return {
    deps: {
      prisma: withModelRoles({}),
      secretStore: {},
      runtime: { describe: () => ({ capabilities: { scripted: false } }), run },
    },
    run: { userId: "user", spaceId: "space" },
    runId: "run",
    bot: { id: "bot" },
    thread: { id: "thread" },
    secrets: [],
  } as unknown as RunContext;
}

it("has no check model when none was chosen, whatever decision keys the deployment holds", async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "fake-key");
  vi.stubEnv("TYPESAFE_API_KEY", "fake-key");
  vi.stubEnv("RAKAZO_AUTO_REVIEW_PROVIDER", "");
  vi.stubEnv("RAKAZO_AUTO_REVIEW_MODEL", "");
  expect(await mailTaskChecker(context(), "operation")).toBeUndefined();
});

it("reads mail with the approval model the deployment named, as a chat model", async () => {
  vi.stubEnv("RAKAZO_AUTO_REVIEW_PROVIDER", "fake-cloud");
  vi.stubEnv("RAKAZO_AUTO_REVIEW_MODEL", "fake-deployment");
  const run = vi.fn(async function* (_request: AgentRunRequest) {
    yield {
      type: "done" as const,
      text: JSON.stringify({ answers: { tasks: { choice: "0", probability: 0.95 } } }),
    };
  });
  const checker = await mailTaskChecker(context(run), "operation");
  expect(checker).toMatchObject({ model: "fake-deployment", calibration: CHAT_MODEL_CALIBRATION });
  await checker!.provider.decide(
    {
      model: "fake-deployment",
      state: {},
      questions: { tasks: { type: "choice", instructions: "", criteria: { "0": "None" } } },
    },
    {
      operationId: "o",
      traceId: "t",
      userId: "user",
      spaceId: "space",
      signal: new AbortController().signal,
    },
  );
  expect(run.mock.calls[0]![0].model).toMatchObject({
    provider: "fake-cloud",
    id: "fake-deployment",
    apiKey: "fixture-model-key",
  });
});
