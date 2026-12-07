import { AiConsentBlocked } from "@rakazo/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { allowPromptedAiConsent, rpc } from "../api/api";
import { promptAiConsent } from "../settings/ai-consent";
import { ensureLiveVoiceConsent } from "./voice";

vi.mock("expo-localization", () => ({ getLocales: () => [{ languageTag: "en-US" }] }));
vi.mock("../settings/ai-consent", () => ({ promptAiConsent: vi.fn() }));
vi.mock("expo-file-system", () => ({ File: class {}, Paths: { cache: "cache" } }));
vi.mock("expo-audio", () => ({
  createAudioPlayer: vi.fn(),
  setAudioModeAsync: vi.fn(async () => undefined),
  setIsAudioActiveAsync: vi.fn(async () => undefined),
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));
vi.mock("expo-speech", () => ({
  speak: vi.fn(),
  stop: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  getAvailableVoicesAsync: vi.fn().mockResolvedValue([]),
}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("../notifications/live-notifications", () => ({
  resumeLiveNotifications: vi.fn(async () => undefined),
  stopLiveNotifications: vi.fn(async () => undefined),
}));
vi.mock("../api/network-cache", () => ({ clearNetworkCache: vi.fn() }));
vi.mock("../thread/send/thread-feedback", () => ({ clearFailedSends: vi.fn() }));
vi.mock("../api/api", () => ({
  aiConsentCoalesceKey: vi.fn(() => "test-consent-context"),
  allowPromptedAiConsent: vi.fn(async () => undefined),
  authHeaders: vi.fn(),
  captureApiRequestContext: vi.fn(),
  currentApiBase: vi.fn(() => "https://api.example"),
  rpc: vi.fn(),
}));
vi.mock("../api/api-server", () => ({
  subscribeConfirmedSpaceSwitch: vi.fn(() => () => {}),
}));

const requestContext = { apiBase: "https://api.example", headers: {} };
const live = { key: "live", name: "Live Provider", use: "live", detail: "", allowed: false };

describe("live voice consent", () => {
  beforeEach(() => {
    vi.mocked(promptAiConsent).mockReset();
    vi.mocked(allowPromptedAiConsent).mockClear();
    vi.mocked(rpc).mockResolvedValue({
      scope: "account-space",
      version: "2026-09-14",
      recipients: [live, { ...live, key: "speech", use: "voice" }],
    } as never);
  });

  it("asks only about live recipients, and saves an allowed one", async () => {
    vi.mocked(promptAiConsent).mockResolvedValue(true);
    await ensureLiveVoiceConsent(requestContext);
    expect(rpc).toHaveBeenCalledWith("aiConsent/status", { uses: ["live"] }, { requestContext });
    expect(promptAiConsent).toHaveBeenCalledTimes(1);
    expect(allowPromptedAiConsent).toHaveBeenCalledWith(
      { scope: "account-space", version: "2026-09-14", keys: ["live"] },
      requestContext,
    );
  });

  it("blocks the call's live voice when sharing is refused", async () => {
    vi.mocked(promptAiConsent).mockResolvedValue(false);
    await expect(ensureLiveVoiceConsent(requestContext)).rejects.toBeInstanceOf(AiConsentBlocked);
    expect(allowPromptedAiConsent).not.toHaveBeenCalled();
  });
});
