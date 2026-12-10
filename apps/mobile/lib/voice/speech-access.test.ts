import { beforeEach, describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ OS: "android" }));

vi.mock("react-native", () => ({ Platform: platform }));

import { speechAccessHint } from "./speech-access";

beforeEach(() => {
  platform.OS = "android";
});

describe("speech access hint", () => {
  it("names the microphone on Android, which has no speech recognition setting", () => {
    expect(speechAccessHint()).toBe(
      "Allow the microphone in Settings, or connect a voice provider that transcribes.",
    );
  });

  it("names speech recognition on iOS", () => {
    platform.OS = "ios";
    expect(speechAccessHint()).toBe(
      "Allow speech recognition in Settings, or connect a voice provider that transcribes.",
    );
  });
});
