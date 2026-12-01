import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runTrial } from "../evals/runner.js";
import type { ModelEmulatorStep } from "../model-emulator.js";
import { startModelEmulator } from "../model-emulator.js";

const databaseAvailable = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);

const write = (id: string, file: string) => ({
  id,
  name: "write_file",
  arguments: { path: `notes/${file}.txt`, content: file },
});

/** Each turn: the model calls it answers with, in order. A call list of several is one parallel step. */
const TURNS: Array<{ ask: string; steps: Array<ReturnType<typeof write>[] | string> }> = [
  { ask: "Say hello.", steps: ["Hello."] },
  {
    ask: "Save a, then b, then c, one at a time.",
    steps: [[write("seq-a", "a")], [write("seq-b", "b")], [write("seq-c", "c")], "Saved a, b, c."],
  },
  {
    ask: "Save d and e together.",
    steps: [[write("par-d", "d"), write("par-e", "e")], "Saved d and e."],
  },
  { ask: "Thanks.", steps: ["Any time."] },
];

describe.skipIf(!databaseAvailable)("prompt cache prefix across turns", () => {
  it("keeps the system prompt and tools fixed across turns and extends each request within one", async () => {
    const fixtureKey = "offline-cache-prefix-key";
    const turnOfRequest: number[] = [];
    const steps: ModelEmulatorStep[] = TURNS.flatMap((turn, turnIndex) =>
      turn.steps.map(
        (step): ModelEmulatorStep => ({
          expect() {
            turnOfRequest.push(turnIndex);
          },
          response:
            typeof step === "string"
              ? { type: "text", text: step }
              : step.length === 1
                ? { type: "tool", ...step[0]! }
                : { type: "tools", calls: step },
        }),
      ),
    );
    const model = await startModelEmulator({ apiKey: fixtureKey, steps });
    const dataDir = await mkdtemp(path.join(tmpdir(), "rakazo-cache-prefix-"));
    try {
      // Loaded only when the suite runs against a database, as the other Postgres journeys do.
      const { createApp } = await import("@rakazo/api/app");
      const result = await runTrial(
        {
          id: "cache-prefix-fixture",
          purpose:
            "The system prompt and tools stay fixed across turns, and each request extends the one before it within a turn.",
          steps: TURNS.map(({ ask }) => ({ ask })),
          grade: () => [],
        },
        1,
        {
          connection: {
            provider: model.model.provider,
            modelId: model.model.id,
            baseUrl: model.baseUrl,
            apiKey: fixtureKey,
            contextWindow: 160_000,
            maxTokens: 4096,
          },
          timeoutMs: 30_000,
          maxToolCalls: 10,
          createApp: (composio) =>
            createApp({
              databaseUrl: process.env.DATABASE_URL!,
              realtimeDatabaseUrl: process.env.DATABASE_URL!,
              authUrl: "http://127.0.0.1:5173",
              webOrigin: "http://127.0.0.1:5173",
              dataDir,
              sandboxProvider: "fake",
              agentRuntime: "pi",
              wakeupDriver: "memory",
              signupsEnabled: "true",
              composio,
              encryptionKey: "offline-cache-prefix-encryption-key",
            }),
        },
      );
      model.assertComplete();
      expect(result.trace.map((step) => step.status)).toEqual(TURNS.map(() => "completed"));
      const requests = model.requests;
      const first = requests[0]!;
      for (let turn = 0; turn < TURNS.length; turn += 1) {
        const ofTurn = requests.filter((_, index) => turnOfRequest[index] === turn);
        for (const request of ofTurn) {
          expect(request.tools, `tools of turn ${turn}`).toEqual(first.tools);
          expect(request.messages[0], `system prompt of turn ${turn}`).toEqual(first.messages[0]);
        }
        // Within a turn each request extends the one before it, tool results included.
        for (let index = 1; index < ofTurn.length; index += 1) {
          const previous = ofTurn[index - 1]!.messages;
          expect(
            ofTurn[index]!.messages.slice(0, previous.length),
            `turn ${turn} request ${index} starts with the one before it`,
          ).toEqual(previous);
        }
        // The Chief's history is the conversation view, which carries the previous reply.
        if (turn > 0) {
          const reply = TURNS[turn - 1]!.steps.at(-1) as string;
          expect(JSON.stringify(ofTurn[0]!.messages.slice(1))).toContain(reply.replace(/.$/, ""));
        }
      }
    } finally {
      await model.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  }, 60_000);
});
