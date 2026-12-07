import type { LiveOpenRequest, LiveSession } from "@rakazo/adapter-kit";
import { LiveVoiceCatalogSchema } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import type { OpenAiGptLiveProvider } from "./openai-gpt-live.js";
import { OPENAI_LIVE_CATALOG, OpenAiLiveVoiceProvider, openaiLive } from "./openai-live-voice.js";
import type { OpenAiRealtimeProvider } from "./openai-realtime.js";
import { openaiVoice } from "./openai-voice.js";

const CONTEXT = {
  operationId: "o",
  traceId: "t",
  spaceId: "s",
  userId: "u",
  signal: new AbortController().signal,
};

function request(model: string): LiveOpenRequest {
  return {
    apiKey: "sk-test",
    endUserRef: "ref",
    config: {
      model,
      voiceId: "marin",
      instructions: "i",
      sessionFacts: "f",
      tools: [],
      turnTaking: "balanced",
      interruptible: true,
      idleTimeoutSeconds: 60,
      maxSessionSeconds: 600,
    },
    client: { transport: "websocket" },
    signal: new AbortController().signal,
  };
}

describe("OpenAI live catalog", () => {
  it("is a valid catalog with GPT-Live first and the default", () => {
    expect(LiveVoiceCatalogSchema.safeParse(OPENAI_LIVE_CATALOG).success).toBe(true);
    expect(OPENAI_LIVE_CATALOG.models[0]).toMatchObject({
      id: "gpt-live-1.1",
      default: true,
      transports: ["webrtc", "websocket"],
      billing: "seconds",
      defaultVoiceId: "marin",
    });
  });

  it("gives every model a default voice it lists, and Realtime the shared ten", () => {
    for (const model of OPENAI_LIVE_CATALOG.models) {
      expect(model.voices.map((voice) => voice.id)).toContain(model.defaultVoiceId);
    }
    const realtime = OPENAI_LIVE_CATALOG.models.filter((model) => model.transports.length === 1);
    expect(realtime.map((model) => [model.id, model.billing, model.voices.length])).toEqual([
      ["gpt-realtime-2.1-mini", "tokens", 10],
      ["gpt-realtime-2.1", "tokens", 10],
    ]);
  });

  it("labels a language voice with its language", () => {
    const voices = OPENAI_LIVE_CATALOG.models[0]?.voices ?? [];
    expect(voices.find((voice) => voice.id === "bossa")?.label).toBe("Bossa (Portuguese)");
    expect(voices.find((voice) => voice.id === "marin")?.label).toBe("Marin");
  });

  it("is attached to the OpenAI voice provider together with its definition", () => {
    expect(openaiVoice.catalog.live).toBe(OPENAI_LIVE_CATALOG);
    expect(openaiVoice.live).toBe(openaiLive);
  });
});

describe("OpenAiLiveVoiceProvider", () => {
  it("describes each model with the capabilities of its family", () => {
    const provider = openaiLive.create({});
    expect(provider.describe("gpt-live-1.1").capabilities).toMatchObject({
      delegation: "provider-native",
      transports: ["webrtc", "websocket"],
      speechEvents: "derived",
      stopTool: false,
      billing: { unit: "seconds", startupSeconds: 15 },
    });
    expect(provider.describe("gpt-realtime-2.1").capabilities).toMatchObject({
      delegation: "function-tool",
      transports: ["websocket"],
      speechEvents: "native",
      stopTool: true,
      billing: { unit: "tokens", startupSeconds: 0 },
      maxSessionSeconds: 3600,
    });
    expect(provider.describe("gpt-live-1.1").id).toBe("openai");
  });

  it("opens the family the model names: gpt-live names to GPT-Live, any other to Realtime", async () => {
    const opened: string[] = [];
    const fake = (family: string) =>
      ({
        describe: () => {
          throw new Error("unused");
        },
        open: async () => {
          opened.push(family);
          return {} as LiveSession;
        },
      }) as unknown as OpenAiGptLiveProvider & OpenAiRealtimeProvider;
    const provider = new OpenAiLiveVoiceProvider({
      gptLive: fake("gpt-live"),
      realtime: fake("realtime"),
    });
    await provider.open(request("gpt-live-1.1"), CONTEXT);
    await provider.open(request("gpt-live-2"), CONTEXT);
    await provider.open(request("gpt-realtime-2.1-mini"), CONTEXT);
    expect(opened).toEqual(["gpt-live", "gpt-live", "realtime"]);
  });
});
