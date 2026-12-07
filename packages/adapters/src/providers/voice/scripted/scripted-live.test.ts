import type { LiveEvent, LiveOpenRequest } from "@rakazo/adapter-kit";
import { LiveVoiceError, VoiceAccountError } from "@rakazo/adapter-kit";
import { deferred, flush } from "@rakazo/core/test-async";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { validateAnswerSdp } from "../../../voice/live/offer-sdp.js";
import { voiceRequestError } from "../../../voice/voice-http.js";
import type { ScriptedLiveClock, ScriptedLiveSession } from "./scripted-live.js";
import { ScriptedLiveProvider, scriptedLive, scriptedLivePreset } from "./scripted-live.js";

const context = {
  operationId: "o",
  traceId: "t",
  spaceId: "s",
  userId: "u",
  signal: new AbortController().signal,
};

function request(overrides: Partial<LiveOpenRequest> = {}): LiveOpenRequest {
  return {
    apiKey: "scripted-live:manual-secret-key",
    endUserRef: "user-ref-1",
    config: {
      model: "scripted-live",
      voiceId: "alloy-test",
      instructions: "be brief",
      sessionFacts: "bot: Ada",
      tools: [],
      turnTaking: "balanced",
      interruptible: true,
      idleTimeoutSeconds: 60,
      maxSessionSeconds: 600,
    },
    client: { transport: "websocket" },
    signal: new AbortController().signal,
    ...overrides,
  };
}

async function open(clock?: ScriptedLiveClock, overrides?: Partial<LiveOpenRequest>) {
  return (await new ScriptedLiveProvider(clock).open(
    request(overrides),
    context,
  )) as ScriptedLiveSession;
}

/** Pulls events as they arrive. */
function collect(session: ScriptedLiveSession) {
  const events: LiveEvent[] = [];
  const done = (async () => {
    for await (const event of session.events()) events.push(event);
  })();
  return { events, done };
}

beforeEach(() => scriptedLive.reset());
afterEach(() => scriptedLive.reset());

describe("scriptedLivePreset", () => {
  it("reads the preset from the fake key and treats anything else as manual", () => {
    expect(scriptedLivePreset("scripted-live:demo")).toBe("demo");
    expect(scriptedLivePreset("scripted-live:secret")).toBe("secret");
    expect(scriptedLivePreset("scripted-live:work")).toBe("work");
    expect(scriptedLivePreset("scripted-live:fail-open")).toBe("fail-open");
    expect(scriptedLivePreset("scripted-live:unknown")).toBe("manual");
    expect(scriptedLivePreset("sk-real-looking-key")).toBe("manual");
  });
});

describe("ScriptedLiveProvider", () => {
  it("describes a function-tool provider that locks the client channel", () => {
    const { capabilities } = new ScriptedLiveProvider().describe("scripted-live");
    expect(capabilities).toMatchObject({
      transports: ["webrtc", "websocket"],
      delegation: "function-tool",
      fullDuplex: true,
      stopTool: true,
      providerTruncates: ["webrtc"],
      silentContext: true,
      clientChannelLocked: true,
      inputTranscription: true,
      speechEvents: "native",
      billing: { unit: "seconds", startupSeconds: 0 },
      maxSessionSeconds: 3600,
    });
  });

  it("answers a webrtc offer with a valid SDP and a websocket one with an audio port", async () => {
    const webrtc = await open(undefined, { client: { transport: "webrtc", offerSdp: "v=0" } });
    const { clientAnswer } = webrtc;
    expect(clientAnswer.transport).toBe("webrtc");
    if (clientAnswer.transport === "webrtc") {
      expect(() => validateAnswerSdp(clientAnswer.answerSdp)).not.toThrow();
    }
    expect(webrtc.audio).toBeUndefined();
    const websocket = await open();
    expect(websocket.clientAnswer).toEqual({ transport: "websocket" });
    expect(websocket.audio).toBeDefined();
  });

  it("rejects open() for the fail-open preset and for a scripted failure", async () => {
    await expect(open(undefined, { apiKey: "scripted-live:fail-open" })).rejects.toThrow();
    scriptedLive.script = { failOpen: voiceRequestError(401, "scripted", "starting", "") };
    await expect(open()).rejects.toBeInstanceOf(VoiceAccountError);
    expect(scriptedLive.sessions).toHaveLength(0);
  });

  it("never records or echoes the key", async () => {
    const session = await open();
    session.emit({ type: "notice", code: "provider" });
    await session.close("client");
    const { events, done } = collect(session);
    await done;
    const everything = JSON.stringify([
      scriptedLive.opened,
      session.clientAnswer,
      events,
      session.received(),
    ]);
    expect(everything).not.toContain("manual-secret-key");
    expect(scriptedLive.opened).toEqual([
      {
        model: "scripted-live",
        voiceId: "alloy-test",
        toolNames: [],
        transport: "websocket",
        endUserRef: "user-ref-1",
      },
    ]);
  });
});

describe("ScriptedLiveSession", () => {
  it("emits ready by default and ends with session.closed", async () => {
    const session = await open();
    session.emit({ type: "notice", code: "provider" });
    await session.close("client");
    const { events, done } = collect(session);
    await done;
    expect(events.map((event) => event.type)).toEqual([
      "session.ready",
      "notice",
      "session.closed",
    ]);
  });

  it("allows one events() consumer", async () => {
    const session = await open();
    session.events();
    expect(() => session.events()).toThrow();
  });

  it("records commands and resolves waitForCommand for earlier and later ones", async () => {
    const session = await open();
    await session.send({ type: "mic.mute", muted: true });
    await expect(session.waitForCommand((c) => c.type === "mic.mute")).resolves.toEqual({
      type: "mic.mute",
      muted: true,
    });
    const later = session.waitForCommand((c) => c.type === "context.append");
    await session.send({ type: "context.append", text: "later fact" });
    await expect(later).resolves.toEqual({ type: "context.append", text: "later fact" });
    expect(session.commands).toHaveLength(2);
    expect(session.received()).toContainEqual({ kind: "context", text: "later fact" });
  });

  it("closes once with the same usage from the injected clock, and refuses sends after", async () => {
    let now = 10_000;
    const session = await open({ now: () => now });
    now += 12_400;
    const first = await session.close("client");
    now += 60_000;
    const second = await session.close("idle");
    expect(first).toEqual({ seconds: 12 });
    expect(second).toEqual(first);
    expect(session.closedWith).toBe("client");
    await expect(session.send({ type: "mic.mute", muted: false })).rejects.toThrow(
      expect.objectContaining({ code: "closed" }),
    );
    await expect(session.send({ type: "mic.mute", muted: false })).rejects.toBeInstanceOf(
      LiveVoiceError,
    );
  });

  it("ends with session.closed provider after the scripted number of commands", async () => {
    scriptedLive.script = { dropAfterCommands: 2 };
    const session = await open();
    const { events, done } = collect(session);
    await session.send({ type: "mic.mute", muted: true });
    await session.send({ type: "mic.mute", muted: false });
    await done;
    expect(events.at(-1)).toMatchObject({ type: "session.closed", reason: "provider" });
    expect(session.closedWith).toBe("provider");
  });

  it("plays what onCommand scripts in answer to a command", async () => {
    scriptedLive.script = {
      onCommand: (command) =>
        command.type === "context.append" ? [{ type: "notice", code: "rate_limited" }] : [],
    };
    const session = await open();
    const { events } = collect(session);
    await session.send({ type: "context.append", text: "x" });
    await vi.waitFor(() => expect(events.map((e) => e.type)).toEqual(["session.ready", "notice"]));
  });

  it("holds events until the gate is released", async () => {
    const gate = deferred();
    scriptedLive.script = { gate: gate.promise };
    const session = await open();
    const { events } = collect(session);
    await flush();
    expect(events).toEqual([]);
    gate.resolve();
    await vi.waitFor(() => expect(events).toEqual([{ type: "session.ready" }]));
  });

  it("maps peer calls to provider events and records what the relay sends", async () => {
    const session = await open();
    const { events } = collect(session);
    const chunks: string[] = [];
    session.audio?.onAudio((chunk) => chunks.push(`${chunk.itemId}:${chunk.generation}`));
    session.userSpeaks("u1", "hello");
    session.assistantSpeaks("a1", new Uint8Array(4));
    session.interrupt("a1");
    session.delegate("call-1", "do it");
    session.audio?.write(new Uint8Array(6));
    session.audio?.reportPlayed("a1", 120);
    session.fail("rate_limit");
    await vi.waitFor(() => expect(events).toHaveLength(9));
    expect(events.map((e) => e.type)).toEqual([
      "session.ready",
      "user.speech",
      "transcript",
      "user.speech",
      "assistant.speech",
      "assistant.speech",
      "assistant.interrupted",
      "task.requested",
      "error",
    ]);
    expect(chunks).toEqual(["a1:0"]);
    expect(session.received()).toContainEqual({ kind: "mic", bytes: 6 });
    expect(session.received()).toContainEqual({ kind: "truncate", itemId: "a1", playedMs: 120 });
  });

  it("ends the call on a fatal failure and on a dropped connection", async () => {
    const failed = await open();
    const failedEvents = collect(failed);
    failed.fail("auth");
    await failedEvents.done;
    expect(failedEvents.events.map((e) => e.type)).toEqual([
      "session.ready",
      "error",
      "session.closed",
    ]);
    const dropped = await open();
    const droppedEvents = collect(dropped);
    dropped.dropConnection();
    await droppedEvents.done;
    expect(droppedEvents.events.at(-1)).toMatchObject({ reason: "provider" });
  });
});

describe("key presets", () => {
  it("keeps the demo assistant speaking with a caption for at least four seconds", async () => {
    const waited: number[] = [];
    const session = await open(
      { delay: async (ms) => void waited.push(ms) },
      { apiKey: "scripted-live:demo" },
    );
    const { events } = collect(session);
    const speaking = () =>
      events.flatMap((e) => (e.type === "assistant.speech" ? [e.speaking] : []));
    await vi.waitFor(() => expect(speaking()).toEqual([true, false]));
    expect(waited.reduce((total, ms) => total + ms, 0)).toBeGreaterThanOrEqual(4000);
    expect(events.some((e) => e.type === "transcript" && e.role === "assistant")).toBe(true);
    expect(events.some((e) => e.type === "task.requested")).toBe(false);
  });

  it.each([
    ["secret", "show a secret card"],
    ["work", "look into pricing in the background"],
  ] as const)("asks for the %s request after the demo", async (preset, text) => {
    const session = await open(
      { delay: async () => undefined },
      { apiKey: `scripted-live:${preset}` },
    );
    const { events } = collect(session);
    await vi.waitFor(() =>
      expect(events.find((e) => e.type === "task.requested")).toMatchObject({
        kind: "request",
        text,
      }),
    );
  });

  it("stops the timeline when the session closes", async () => {
    const wait = deferred();
    const session = await open({ delay: () => wait.promise }, { apiKey: "scripted-live:work" });
    const { events, done } = collect(session);
    await vi.waitFor(() => expect(events.some((e) => e.type === "assistant.speech")).toBe(true));
    await session.close("client");
    wait.resolve();
    await done;
    expect(events.some((e) => e.type === "task.requested")).toBe(false);
  });
});
