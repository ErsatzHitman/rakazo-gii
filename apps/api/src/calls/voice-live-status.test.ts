import { InMemoryRealtimeFanout } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import type * as Database from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { deploymentVoiceFromEnv } from "../voice/deployment-config.js";
import { LiveVoiceService } from "./live/live-service.js";
import { createLiveTicketCodec } from "./live-relay/ticket.js";
import { effectiveVoiceStatus } from "./voice.js";

vi.mock("@rakazo/db", async (original) => ({
  ...(await original<typeof Database>()),
  remainingSpeechAllowance: vi.fn(async () => 1000000n),
}));

const actor = { userId: "test-user", spaceId: "test-space" } as Actor;
const speechPrice = {
  model: "speech-model",
  unit: "characters",
  microsPerUnit: 15,
  maxRequestMicros: 100000,
  source: "https://pricing.example/speech",
  version: "test-v1",
};
const deploymentVoice = deploymentVoiceFromEnv(
  JSON.stringify({
    provider: "scripted",
    allowUnmeteredUsage: true,
    connection: { plaintext: "fake-server-key" },
    voiceId: "test-voice",
    pricing: { synthesize: speechPrice, transcribe: { ...speechPrice, unit: "seconds" } },
    live: {
      model: "scripted-live",
      voiceId: "alloy-test",
      price: {
        unit: "seconds",
        microsPerUnit: 4,
        source: "https://pricing.example/live",
        version: "test-v1",
      },
    },
  }),
);

function statusDeps(options: {
  member?: { provider?: string; liveEnabled: boolean };
  deployment?: boolean;
  callsEnabled?: boolean;
  canAdmit?: boolean;
}) {
  const preference = options.member && {
    credential: {
      id: "cred-1",
      userId: actor.userId,
      provider: options.member.provider ?? "scripted",
      secretId: "secret-1",
      createdAt: new Date(0),
      updatedAt: new Date(0),
    },
    isDefault: true,
    voiceId: "alloy-test",
    speechModel: null,
  };
  const deps = {
    env: {
      deploymentVoice: options.deployment ? deploymentVoice : undefined,
    },
    prisma: {
      spaceSettingOverride: { findUnique: vi.fn(async () => null) },
      userVoicePreference: { findFirst: vi.fn(async () => preference ?? null) },
      spaceVoicePreference: { findFirst: vi.fn(async () => null) },
      userVoiceCredential: {
        findFirst: vi.fn(async () => null),
        findUnique: vi.fn(
          async () => options.member && { liveEnabled: options.member.liveEnabled },
        ),
      },
      secret: { findFirst: vi.fn(async () => null) },
    },
    secrets: { load: vi.fn() },
  } as never;
  const meter = { canAdmit: vi.fn(async () => options.canAdmit ?? true), admit: vi.fn() };
  const service = new LiveVoiceService({
    deps,
    realtime: new InMemoryRealtimeFanout(),
    meter,
    tickets: createLiveTicketCodec("test-ticket-secret"),
    endUserKey: "test-end-user-key",
  });
  if (options.callsEnabled !== false)
    (deps as { liveVoice?: LiveVoiceService }).liveVoice = service;
  return { deps, meter };
}

describe("live status on the voice status", () => {
  it("is absent when nothing can hold a live call", async () => {
    const { deps } = statusDeps({ member: { provider: "no-live-here", liveEnabled: true } });
    expect(await effectiveVoiceStatus(deps, actor)).not.toHaveProperty("live");
  });

  it("is absent when the deployment has calls off", async () => {
    const { deps } = statusDeps({ deployment: true, callsEnabled: false });
    expect(await effectiveVoiceStatus(deps, actor)).not.toHaveProperty("live");
  });

  it("is operator funded and always opted in when the deployment pays", async () => {
    const { deps } = statusDeps({ deployment: true });
    expect((await effectiveVoiceStatus(deps, actor)).live).toEqual({
      available: true,
      funding: "operator",
      optedIn: true,
      transports: ["webrtc", "websocket"],
      label: expect.any(String),
    });
  });

  it("is unavailable when the operator's allowance is spent", async () => {
    const { deps } = statusDeps({ deployment: true, canAdmit: false });
    expect((await effectiveVoiceStatus(deps, actor)).live).toMatchObject({ available: false });
  });

  it("shows a member's own connection as not opted in until they choose it", async () => {
    const { deps, meter } = statusDeps({ member: { liveEnabled: false } });
    expect((await effectiveVoiceStatus(deps, actor)).live).toMatchObject({
      available: false,
      funding: "user",
      optedIn: false,
    });
    expect(meter.canAdmit).not.toHaveBeenCalled();
  });

  it("is available on the member's own key once they opt in, without a meter", async () => {
    const { deps, meter } = statusDeps({ member: { liveEnabled: true }, deployment: true });
    expect((await effectiveVoiceStatus(deps, actor)).live).toMatchObject({
      available: true,
      funding: "user",
      optedIn: true,
    });
    expect(meter.canAdmit).not.toHaveBeenCalled();
  });
});
