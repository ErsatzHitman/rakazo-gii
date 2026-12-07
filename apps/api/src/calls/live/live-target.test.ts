import type { Actor } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import { deploymentVoiceFromEnv } from "../../voice/deployment-config.js";
import { chooseLive, resolveLiveTarget } from "./live-target.js";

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

function deps(options: {
  member?: { liveEnabled: boolean; provider?: string };
  deployment?: boolean;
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
    voiceId: "member-voice",
    speechModel: null,
  };
  return {
    env: { deploymentVoice: options.deployment ? deploymentVoice : undefined },
    prisma: {
      spaceSettingOverride: { findUnique: vi.fn().mockResolvedValue(null) },
      userVoicePreference: { findFirst: vi.fn().mockResolvedValue(preference ?? null) },
      spaceVoicePreference: { findFirst: vi.fn().mockResolvedValue(null) },
      userVoiceCredential: {
        findFirst: vi.fn().mockResolvedValue(null),
        findUnique: vi
          .fn()
          .mockResolvedValue(options.member && { liveEnabled: options.member.liveEnabled }),
      },
      secret: {
        findFirst: vi.fn().mockResolvedValue({ id: "secret-1", ciphertext: "sealed" }),
      },
    },
    secrets: { load: vi.fn().mockResolvedValue("member-key") },
  } as never;
}
const offered = { transports: ["webrtc", "websocket"] as const };

describe("choosing who runs a live call", () => {
  it("prefers the member's own connection once they opted in", async () => {
    const choice = await chooseLive(
      deps({ member: { liveEnabled: true }, deployment: true }),
      actor,
    );
    expect(choice).toMatchObject({ funding: "user", optedIn: true, providerId: "scripted" });
  });

  it("falls back to the deployment when the member has not opted in", async () => {
    const choice = await chooseLive(
      deps({ member: { liveEnabled: false }, deployment: true }),
      actor,
    );
    expect(choice).toMatchObject({ funding: "deployment", optedIn: true });
  });

  it("reports an unopted connection when nobody else would pay, and nothing otherwise", async () => {
    expect(await chooseLive(deps({ member: { liveEnabled: false } }), actor)).toMatchObject({
      funding: "user",
      optedIn: false,
    });
    expect(await chooseLive(deps({}), actor)).toBeUndefined();
  });

  it("ignores a connection whose provider has no live catalog", async () => {
    expect(
      await chooseLive(deps({ member: { liveEnabled: true, provider: "no-live-here" } }), actor),
    ).toBeUndefined();
  });
});

describe("resolving a live target", () => {
  it("uses the member's key and voice, with no meter price, and decrypts only here", async () => {
    const d = deps({ member: { liveEnabled: true } });
    const resolved = await resolveLiveTarget(d, actor, offered);
    expect(resolved).toMatchObject({
      target: {
        apiKey: "member-key",
        funding: "user",
        transport: "webrtc",
        model: "scripted-live",
      },
    });
    expect("target" in resolved && resolved.target.price).toBeUndefined();
  });

  it("answers not_opted_in without reading the key", async () => {
    const d = deps({ member: { liveEnabled: false } });
    expect(await resolveLiveTarget(d, actor, offered)).toEqual({ reason: "not_opted_in" });
    expect((d as { secrets: { load: unknown } }).secrets.load).not.toHaveBeenCalled();
  });

  it("uses the deployment's key, price and limits when the operator pays", async () => {
    const resolved = await resolveLiveTarget(deps({ deployment: true }), actor, offered);
    expect(resolved).toMatchObject({
      target: {
        apiKey: "fake-server-key",
        funding: "deployment",
        price: { model: "scripted-live", microsPerUnit: 4, unit: "seconds" },
        limits: { maxSessionSeconds: 1800, idleTimeoutSeconds: 120, standbyMaxSeconds: 600 },
      },
    });
  });

  it("is off with nothing configured", async () => {
    expect(await resolveLiveTarget(deps({}), actor, offered)).toEqual({ reason: "off" });
  });

  it("picks the transport the client offers and refuses when none matches", async () => {
    const d = deps({ deployment: true });
    const only = await resolveLiveTarget(d, actor, { transports: ["websocket"] });
    expect(only).toMatchObject({ target: { transport: "websocket" } });
    expect(await resolveLiveTarget(d, actor, { transports: [] })).toEqual({
      reason: "no_transport",
    });
  });

  it("uses the member's voice when the live catalog lists it, else the model's default", async () => {
    const d = deps({ member: { liveEnabled: true } });
    const resolved = await resolveLiveTarget(d, actor, offered);
    // "member-voice" is a speech voice the live catalog does not list.
    expect(resolved).toMatchObject({
      target: { voiceId: expect.not.stringMatching("member-voice") },
    });
  });
});
