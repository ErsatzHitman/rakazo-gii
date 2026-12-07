import { afterEach, describe, expect, it, vi } from "vitest";
import { aiRecipient } from "./ai-consent.js";

afterEach(() => vi.unstubAllGlobals());

describe("mobile AI recipient disclosure", () => {
  it("identifies both gateways without querying or changing their routing", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    for (const provider of ["openrouter", "vercel-ai-gateway"]) {
      const recipient = aiRecipient({ provider, use: "model" });
      expect(recipient?.detail).toBe("Forwards to model providers");
      expect(recipient?.privacyUrl).toBeTruthy();
      expect(recipient).not.toHaveProperty("payloadFields");
    }
    expect(fetch).not.toHaveBeenCalled();
  });
  it("adds no detail for direct providers", () => {
    expect(aiRecipient({ provider: "openai", use: "model" })?.detail).toBe("");
  });
  it("supports custom endpoints without exposing secrets or inventing a provider policy", () => {
    const recipient = aiRecipient({
      provider: "openai-compatible",
      use: "model",
      baseUrl: "https://user:password@example.com/private?token=secret",
    })!;
    expect(recipient.name).toContain("https://example.com");
    expect(JSON.stringify(recipient)).not.toMatch(/password|private|token|secret/);
    expect(recipient.privacyUrl).toBeUndefined();
    expect(
      aiRecipient({
        provider: "openai-compatible",
        use: "model",
        baseUrl: "https://example.com/other",
      })?.key,
    ).not.toBe(recipient.key);
  });
  it("supports local models without a hosted dependency", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(
      aiRecipient({ provider: "local", use: "model", baseUrl: "http://127.0.0.1:11434/v1" })?.name,
    ).toContain("http://127.0.0.1:11434");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("keeps live voice apart from speech, so approving one never approves the other", () => {
    const voice = aiRecipient({ provider: "openai", use: "voice" })!;
    const live = aiRecipient({ provider: "openai", use: "live" })!;
    expect(live.use).toBe("live");
    expect(live.key).not.toBe(voice.key);
    expect(live.name).toBe(voice.name);
    expect(live.privacyUrl).toBe(voice.privacyUrl);
  });
  it("asks again for live voice when the provider or the endpoint changes, not for the model", () => {
    const live = aiRecipient({ provider: "openai", use: "live" })!;
    expect(aiRecipient({ provider: "openai", use: "live" })?.key).toBe(live.key);
    expect(aiRecipient({ provider: "elevenlabs", use: "live" })?.key).not.toBe(live.key);
    expect(
      aiRecipient({ provider: "openai", use: "live", baseUrl: "https://live.example.test/v1" })
        ?.key,
    ).not.toBe(live.key);
  });
  it("names no live recipient for the offline scripted provider", () => {
    expect(aiRecipient({ provider: "scripted", use: "live" })).toBeNull();
  });
});
