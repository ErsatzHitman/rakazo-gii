import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const moduleRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../modules/rakazo-voice-stream",
);
const sources = resolve(moduleRoot, "android/src/main/java/com/rakazo/voicestream");

function read(path: string) {
  return readFileSync(resolve(moduleRoot, path), "utf8");
}
const ios = () => `${read("ios/RakazoVoiceStreamModule.swift")}\n${read("ios/VoiceEngine.swift")}`;
const android = () =>
  ["RakazoVoiceStreamModule", "VoiceCapture", "VoicePlayback"]
    .map((file) => readFileSync(resolve(sources, `${file}.kt`), "utf8"))
    .join("\n");

const NATIVE_FUNCTIONS = [
  "getCapabilities",
  "start",
  "stop",
  "setMicMuted",
  "enqueuePlayback",
  "flush",
];
const NATIVE_EVENTS = ["onMicPcm", "onLevel", "onPlayback", "onRoute", "onInterruption", "onError"];

describe("native voice stream module", () => {
  it("is autolinked on both platforms under one name", () => {
    const config = JSON.parse(read("expo-module.config.json"));
    expect(config.platforms).toEqual(["android", "apple"]);
    expect(config.android.modules).toEqual(["com.rakazo.voicestream.RakazoVoiceStreamModule"]);
    expect(config.apple.modules).toEqual(["RakazoVoiceStreamModule"]);
    expect(read("ios/RakazoVoiceStreamModule.swift")).toContain('Name("RakazoVoiceStream")');
    expect(readFileSync(resolve(sources, "RakazoVoiceStreamModule.kt"), "utf8")).toContain(
      'Name("RakazoVoiceStream")',
    );
  });

  it("offers the same functions and events on iOS and Android", () => {
    for (const source of [ios(), android()]) {
      for (const name of NATIVE_FUNCTIONS) expect(source).toContain(`Function("${name}")`);
      for (const name of NATIVE_EVENTS) expect(source).toContain(`"${name}"`);
    }
  });

  it("reports the API version and sample rate the JavaScript wrapper checks", () => {
    const constant = /LIVE_STREAM_API_VERSION = (\d+)/.exec(
      readFileSync(resolve(moduleRoot, "../../lib/calls/live/voice-stream.ts"), "utf8"),
    );
    expect(constant?.[1]).toBeDefined();
    expect(/static let apiVersion = (\d+)/.exec(ios())?.[1]).toBe(constant?.[1]);
    expect(/API_VERSION = (\d+)/.exec(android())?.[1]).toBe(constant?.[1]);
    expect(ios()).toContain('"apiVersion": Self.apiVersion');
    expect(android()).toContain('"apiVersion" to API_VERSION');
    expect(ios()).toContain("sampleRate = 24_000.0");
    expect(android()).toContain("OUTPUT_RATE = 24_000");
  });

  it("captures through iOS voice processing and counts rendered playback", () => {
    const source = ios();
    expect(source).toContain("setVoiceProcessingEnabled(true)");
    expect(source).toContain(".voiceChat");
    expect(source).toContain(".playAndRecord");
    expect(source).toContain(".dataPlayedBack");
    expect(source).toContain("playedFrames += frames");
    expect(source).toContain("func flush(");
    expect(source).toContain("player?.stop()");
    expect(source).toContain(".AVAudioEngineConfigurationChange");
    expect(source).toContain("AVAudioSession.interruptionNotification");
    // JavaScript releases the audio session when the call ends.
    expect(source).not.toContain("setActive(false)");
  });

  it("captures through Android voice communication with echo cancellation and counts the playback head", () => {
    const source = android();
    expect(source).toContain("MediaRecorder.AudioSource.VOICE_COMMUNICATION");
    expect(source).toContain("AcousticEchoCanceler");
    expect(source).toContain("NoiseSuppressor");
    expect(source).toContain("USAGE_VOICE_COMMUNICATION");
    expect(source).toContain("AudioManager.MODE_IN_COMMUNICATION");
    expect(source).toContain("playbackHeadPosition");
    expect(source).toContain("it.flush()");
    expect(source).toContain("fun flush(");
  });

  it("asks Android only for the microphone and audio routing", () => {
    const manifest = readFileSync(
      resolve(moduleRoot, "android/src/main/AndroidManifest.xml"),
      "utf8",
    );
    expect(manifest).toContain("android.permission.RECORD_AUDIO");
    expect(manifest).toContain("android.permission.MODIFY_AUDIO_SETTINGS");
    expect(manifest.match(/<uses-permission /g)).toHaveLength(2);
  });
});
