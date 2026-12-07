import { describe, expect, it } from "vitest";
import { MessageBlock } from "../threads/message-blocks.js";
import { VoiceCatalogEntrySchema, VoiceStatusSchema } from "./voice.js";

const status = { configured: true, ready: true, transcribe: true, provider: "p", voiceId: "v" };
const live = {
  available: true,
  funding: "operator",
  optedIn: true,
  transports: ["webrtc", "websocket"],
  label: "Live",
};

describe("voice live contract", () => {
  it("parses a status with and without live", () => {
    expect(VoiceStatusSchema.parse(status).live).toBeUndefined();
    expect(VoiceStatusSchema.parse({ ...status, live }).live?.funding).toBe("operator");
  });

  it("parses a catalog entry that offers live", () => {
    const entry = {
      id: "p",
      name: "P",
      description: "",
      transcribe: false,
      live: {
        models: [
          {
            id: "m",
            label: "M",
            transports: ["websocket"],
            voices: [{ id: "v", label: "V" }],
            defaultVoiceId: "v",
            billing: "seconds",
          },
        ],
      },
    };
    expect(VoiceCatalogEntrySchema.safeParse(entry).success).toBe(true);
    expect(VoiceCatalogEntrySchema.safeParse({ ...entry, live: { models: [] } }).success).toBe(
      false,
    );
  });

  it("caps the voice call transcript at 200 entries of 4096 characters", () => {
    const block = (transcript: { role: string; text: string; at: string }[]) =>
      MessageBlock.safeParse({ kind: "voice_call", title: "Call", farewell: "", transcript });
    const turn = { role: "user", text: "hi", at: "2026-12-07T10:00:00.000Z" };
    expect(block(Array.from({ length: 200 }, () => turn)).success).toBe(true);
    expect(block(Array.from({ length: 201 }, () => turn)).success).toBe(false);
    expect(block([{ ...turn, text: "a".repeat(4097) }]).success).toBe(false);
    expect(
      MessageBlock.safeParse({ kind: "voice_call", title: "Call", farewell: "" }).success,
    ).toBe(true);
  });
});
