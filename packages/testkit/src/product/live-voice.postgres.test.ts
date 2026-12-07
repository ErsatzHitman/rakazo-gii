import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LiveCommand, LiveEvent } from "@rakazo/adapter-kit";
import type { ScriptedLiveSession } from "@rakazo/adapters";
import { scriptedLive } from "@rakazo/adapters";
import type { LiveStartResult, ThreadSnapshot } from "@rakazo/contracts";
import { LIVE_RELAY_PATH } from "@rakazo/contracts";
import { callClientNonce, delegateNonceSuffix } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { chiefBot } from "../fixture-bots.js";
import { sessionCookieHeader } from "../index.js";
import { asSystem } from "../system-db.js";

process.env.WAKEUP_DRIVER = "memory";
process.env.SANDBOX_PROVIDER = "fake";
process.env.AGENT_RUNTIME = "scripted";
process.env.PHONE_CALLS_ENABLED = "true";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeLive = hasDb ? describe : describe.skip;

type App = {
  request: (input: string | Request, init?: RequestInit) => Response | Promise<Response>;
};

const KEY = "scripted-live:manual";
const stamp = Date.now();
/** A browser offer with one audio section and the unused data channel; the marker is unique. */
const OFFER = [
  "v=0",
  "o=- 1 1 IN IP4 127.0.0.1",
  "s=-",
  "t=0 0",
  "m=audio 9 UDP/TLS/RTP/SAVPF 111",
  `a=ice-ufrag:LIVEOFFER${stamp}`,
  "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
  "",
].join("\r\n");

type Caller = { cookie: string; userId: string; botId: string; threadId: string };

/** Offline journeys: the scripted live provider stands in for the vendor, so no socket opens. */
describeLive("live voice calls", () => {
  let app: App;
  let prisma: PrismaClient;
  let stop: () => Promise<void>;
  const dataDir = mkdtempSync(path.join(tmpdir(), "rakazo-live-voice-"));
  let counter = 0;
  const nextNumber = () => {
    counter += 1;
    return counter;
  };

  beforeAll(async () => {
    const { createApp } = await import("@rakazo/api/app");
    const handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
    });
    app = handles.app;
    prisma = asSystem(handles.prisma);
    stop = handles.stop;
  });

  beforeEach(() => {
    scriptedLive.reset();
  });

  afterAll(async () => {
    await stop?.();
  });

  const uniqueCallId = () => `call-${stamp}-${nextNumber()}`;

  /** A member with a live-capable scripted voice connection, opted in. The scripted provider names no outside recipient, so no consent is asked. */
  async function newCaller(name: string): Promise<Caller> {
    const cookie = await signup(
      app,
      `live-${name.toLowerCase().replace(/[^a-z]+/g, "-")}-${stamp}-${nextNumber()}@rakazo.test`,
      name,
    );
    const call = (procedure: string, input?: unknown) =>
      rpc<unknown>(app, cookie, procedure, input);
    const bot = await chiefBot(call);
    await rpc(app, cookie, "voice/connect", { provider: "scripted", apiKey: KEY });
    await rpc(app, cookie, "voice/live/setOptIn", { enabled: true });
    const me = await rpc<{ userId: string }>(app, cookie, "me");
    const thread = await prisma.thread.findFirstOrThrow({ where: { botId: bot.id } });
    // The introduction turn is not part of any call: wait until the thread is quiet.
    await waitForDatabase(
      async () =>
        (await prisma.run.count({ where: { botId: bot.id, status: { in: ACTIVE } } })) === 0,
    );
    return { cookie, userId: me.userId, botId: bot.id, threadId: thread.id };
  }

  async function start(caller: Caller, callId: string, extra: Record<string, unknown> = {}) {
    return rpc<LiveStartResult>(app, caller.cookie, "voice/live/start", {
      botId: caller.botId,
      callId,
      transports: ["webrtc"],
      offerSdp: OFFER,
      ...extra,
    });
  }

  /** Starts a webrtc call and returns what the test drives it with. */
  async function startCall(caller: Caller) {
    const callId = uniqueCallId();
    const result = await start(caller, callId);
    if (!result.available) throw new Error(`live call unavailable: ${result.reason}`);
    const session = scriptedLive.latest();
    if (!session) throw new Error("the provider was never opened");
    return { callId, sessionId: result.sessionId, session, result };
  }

  const hangUp = (caller: Caller, call: { callId: string; sessionId: string }) =>
    rpc(app, caller.cookie, "voice/live/end", {
      botId: caller.botId,
      callId: call.callId,
      sessionId: call.sessionId,
    });

  /** What a person says to the voice model, then the model hands it over. */
  function say(session: ScriptedLiveSession, itemId: string, taskId: string, text: string) {
    session.userSpeaks(itemId, text);
    session.delegate(taskId, text);
  }

  const acked = (session: ScriptedLiveSession, taskId: string) =>
    session.waitForCommand(
      (command): command is Extract<LiveCommand, { type: "task.ack" }> =>
        command.type === "task.ack" && command.taskId === taskId,
    ) as Promise<Extract<LiveCommand, { type: "task.ack" }>>;

  const said = (session: ScriptedLiveSession, kind: string) =>
    session.commands.filter((command) => command.type === "task.say" && command.kind === kind);

  const callMessages = (caller: Caller, callId: string) =>
    prisma.message.findMany({
      where: { threadId: caller.threadId, clientNonce: { startsWith: `call:${callId}:` } },
    });

  it("starts a call whose answer and stored rows hold no key and no offer", async () => {
    const caller = await newCaller("Starter");
    const callId = uniqueCallId();
    // Before consent and opt-in the same request keeps the turn-based call.
    const other = await newCaller("Not Opted");
    await rpc(app, other.cookie, "voice/live/setOptIn", { enabled: false });
    expect(await start(other, uniqueCallId())).toEqual({
      available: false,
      reason: "not_opted_in",
    });
    expect(scriptedLive.opened).toHaveLength(0);

    const result = await start(caller, callId);
    expect(result).toMatchObject({
      available: true,
      transport: { type: "webrtc", answerSdp: expect.stringContaining("v=0") },
    });
    expect(scriptedLive.opened).toHaveLength(1);
    expect(scriptedLive.opened[0]).toMatchObject({
      transport: "webrtc",
      toolNames: expect.any(Array),
    });
    expect(JSON.stringify(scriptedLive.opened)).not.toContain(KEY);
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(JSON.stringify(result)).not.toContain(`LIVEOFFER${stamp}`);

    if (!result.available) throw new Error("unreachable");
    await hangUp(caller, { callId, sessionId: result.sessionId });
    const stored = JSON.stringify({
      events: await prisma.event.findMany({ where: { threadId: caller.threadId } }),
      messages: await prisma.message.findMany({ where: { threadId: caller.threadId } }),
      runs: await prisma.run.findMany({ where: { botId: caller.botId } }),
      security: await prisma.securityEvent.findMany({ where: { userId: caller.userId } }),
    });
    expect(stored).toContain("voice.live.started");
    expect(stored).not.toContain(KEY);
    expect(stored).not.toContain(`LIVEOFFER${stamp}`);
  });

  it("hands a websocket call a ticket and opens no provider session", async () => {
    const caller = await newCaller("Socket");
    const result = await start(caller, uniqueCallId(), {
      transports: ["websocket"],
      offerSdp: undefined,
    });
    expect(result).toMatchObject({
      available: true,
      transport: { type: "websocket", path: LIVE_RELAY_PATH, ticket: expect.any(String) },
    });
    expect(scriptedLive.opened).toHaveLength(0);
    expect(scriptedLive.sessions).toHaveLength(0);
  });

  it("closes a member's first call when they start a second", async () => {
    const caller = await newCaller("Supersede");
    const first = await startCall(caller);
    const firstSession = first.session;
    const second = await startCall(caller);
    expect(second.session).not.toBe(firstSession);
    expect(firstSession.closedWith).toBeDefined();
    expect(firstSession.received()).toContainEqual({ kind: "close" });
    expect(second.session.closedWith).toBeUndefined();
    await hangUp(caller, second);
  });

  it("keeps another member out of the call, its end and its events", async () => {
    const owner = await newCaller("Owner");
    const outsider = await newCaller("Outsider");
    const call = await startCall(owner);

    const foreign = await raw(app, outsider.cookie, "voice/live/start", {
      botId: owner.botId,
      callId: uniqueCallId(),
      transports: ["webrtc"],
      offerSdp: OFFER,
    });
    expect(foreign.status).toBeGreaterThanOrEqual(400);
    expect(scriptedLive.opened).toHaveLength(1);

    const hijack = await raw(app, outsider.cookie, "voice/live/end", {
      botId: owner.botId,
      callId: call.callId,
      sessionId: call.sessionId,
    });
    expect(hijack.status).toBeGreaterThanOrEqual(400);
    expect(call.session.closedWith).toBeUndefined();

    // Both read the same session id; only the owner's topic carries it.
    const watching = [owner, outsider].map((who) => {
      const controller = new AbortController();
      const chunks: string[] = [];
      const done = (async () => {
        const response = await app.request("/rpc/voice/live/events", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: who.cookie,
            origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({ json: { sessionId: call.sessionId } }),
          signal: controller.signal,
        });
        const reader = response.body?.getReader();
        if (!reader) return;
        const decoder = new TextDecoder();
        try {
          for (;;) {
            const next = await reader.read();
            if (next.done) return;
            chunks.push(decoder.decode(next.value));
          }
        } catch {
          // Aborted by the test once the owner's stream ended.
        }
      })();
      return { controller, chunks, done };
    });
    const [ownerStream, outsiderStream] = watching as [
      (typeof watching)[number],
      (typeof watching)[number],
    ];
    // Subscriptions are made while the stream starts; give both a moment through the live topic.
    let attempt = 0;
    await vi.waitFor(
      () => {
        attempt += 1;
        call.session.emit({
          type: "transcript",
          role: "assistant",
          itemId: `a-${attempt}`,
          text: "Visible only to the owner.",
          final: false,
        });
        expect(ownerStream.chunks.join("")).toContain("Visible only to the owner.");
      },
      { timeout: 10_000, interval: 100 },
    );
    await hangUp(owner, call);
    await ownerStream.done;
    outsiderStream.controller.abort();
    await outsiderStream.done;
    expect(ownerStream.chunks.join("")).toContain("ended");
    expect(outsiderStream.chunks.join("")).not.toContain("Visible only to the owner.");
  });

  it("starts one run for a delegated request and none for its replay", async () => {
    const caller = await newCaller("Delegate");
    const call = await startCall(caller);
    const { session } = call;
    const taskId = "task-pricing";

    say(session, "u-1", taskId, "look into pricing in the background");
    expect((await acked(session, taskId)).result.status).toBe("started");

    const nonce = callClientNonce(call.callId, delegateNonceSuffix(taskId));
    const [message, ...rest] = await prisma.message.findMany({
      where: { threadId: caller.threadId, clientNonce: nonce },
    });
    expect(rest).toHaveLength(0);
    expect(message?.role).toBe("user");
    const runsOf = () => prisma.run.findMany({ where: { sourceMessageId: message!.id } });
    expect(await runsOf()).toHaveLength(1);

    // The same task id again, once the first turn is over, is the same message and the same run.
    await waitForDatabase(async () =>
      (await runsOf()).every((run) => ["completed", "failed"].includes(run.status)),
    );
    session.userSpeaks("u-2", "look into pricing in the background");
    session.delegate(taskId, "look into pricing in the background");
    await vi.waitFor(() =>
      expect(
        session.commands.filter((c) => c.type === "task.ack" && c.taskId === taskId),
      ).toHaveLength(2),
    );
    const replay = session.commands.filter(
      (command): command is Extract<LiveCommand, { type: "task.ack" }> =>
        command.type === "task.ack" && command.taskId === taskId,
    )[1];
    expect(replay?.result.status).toBe("started");
    expect(
      await prisma.message.count({ where: { threadId: caller.threadId, clientNonce: nonce } }),
    ).toBe(1);
    expect(await runsOf()).toHaveLength(1);
    await hangUp(caller, call);
  });

  it("narrates a helper result once", async () => {
    const caller = await newCaller("Result");
    const call = await startCall(caller);
    const { session } = call;

    say(session, "u-1", "task-result", "look into pricing in the background");
    expect((await acked(session, "task-result")).result.status).toBe("started");
    await session.waitForCommand(
      (command) => command.type === "task.say" && command.kind === "result",
    );
    // The helper has reported back; nothing more is said about it.
    await waitForDatabase(
      async () =>
        (await prisma.run.count({
          where: { botId: caller.botId, trigger: "helper_result", status: "completed" },
        })) > 0,
    );
    expect(said(session, "result")).toHaveLength(1);
    await hangUp(caller, call);
  });

  it("sends an approval to the screen and refuses to take it by voice", async () => {
    const caller = await newCaller("Approval");
    const call = await startCall(caller);
    const { session } = call;

    say(session, "u-1", "task-approval", "fetch approval card");
    expect((await acked(session, "task-approval")).result.status).toBe("started");
    await session.waitForCommand(
      (command) => command.type === "task.say" && command.kind === "screen",
    );

    const snapshot = await rpc<ThreadSnapshot>(app, caller.cookie, "threads/get", {
      botId: caller.botId,
    });
    const waiting = [...snapshot.messages]
      .reverse()
      .find((message) =>
        message.blocks.some((block) => block.kind === "ask" && block.status !== "answered"),
      );
    expect(waiting?.runId).toBeDefined();
    const answer = {
      botId: caller.botId,
      runId: waiting!.runId!,
      messageId: waiting!.id,
      answer: "allow",
    };

    const spoken = await raw(app, caller.cookie, "threads/answer", {
      ...answer,
      clientNonce: callClientNonce(call.callId, "d-forged"),
    });
    expect(spoken.status).toBe(403);
    expect(await spoken.text()).toContain("ANSWER_ON_SCREEN");
    expect((await prisma.run.findUniqueOrThrow({ where: { id: answer.runId } })).status).toBe(
      "waiting_input",
    );

    await rpc(app, caller.cookie, "threads/answer", answer);
    await waitForDatabase(
      async () =>
        (await prisma.run.findUniqueOrThrow({ where: { id: answer.runId } })).status ===
        "completed",
    );
    await hangUp(caller, call);
  });

  it("holds the microphone and drops the transcript while a code is asked for", async () => {
    const caller = await newCaller("Secret");
    const call = await startCall(caller);
    const { session } = call;

    session.emit({
      type: "transcript",
      role: "assistant",
      itemId: "a-1",
      text: "Sure, one moment.",
      final: true,
    });
    say(session, "u-1", "task-secret", "show a secret card");
    expect((await acked(session, "task-secret")).result.status).toBe("started");
    await session.waitForCommand((command) => command.type === "mic.mute" && command.muted);

    session.userSpeaks("u-2", "my code is 424242");
    session.emit({
      type: "transcript",
      role: "assistant",
      itemId: "a-2",
      text: "Heard the code 424242.",
      final: true,
    });
    await hangUp(caller, call);

    const said = session.commands.filter((command) => command.type === "task.say");
    expect(said.map((command) => command.kind)).toEqual(["screen"]);
    const spokenToTheModel = JSON.stringify(session.commands);
    expect(spokenToTheModel).not.toContain("API key");
    const marker = await prisma.message.findUniqueOrThrow({
      where: {
        threadId_clientNonce: {
          threadId: caller.threadId,
          clientNonce: `call:${call.callId}:marker`,
        },
      },
    });
    const stored = JSON.stringify(marker.blocks);
    expect(stored).toContain("Sure, one moment.");
    expect(stored).not.toContain("424242");
  });

  it("resumes the same run when a spoken choice answers its question", async () => {
    const caller = await newCaller("Choice");
    const call = await startCall(caller);
    const { session } = call;

    say(session, "u-1", "task-cities", "pick from these cities");
    expect((await acked(session, "task-cities")).result.status).toBe("started");
    await session.waitForCommand(
      (command) => command.type === "task.say" && command.kind === "ask",
    );
    const asked = await prisma.run.findFirstOrThrow({
      where: { botId: caller.botId, status: "waiting_input" },
    });

    say(session, "u-2", "task-berlin", "Berlin");
    expect((await acked(session, "task-berlin")).result.status).toBe("answered");
    await waitForDatabase(
      async () =>
        (await prisma.run.findUniqueOrThrow({ where: { id: asked.id } })).status === "completed",
    );
    const runs = await prisma.run.findMany({ where: { botId: caller.botId, trigger: "user" } });
    expect(runs.map((run) => run.id)).toEqual([asked.id]);
    const answered = await prisma.message.findMany({
      where: { threadId: caller.threadId, runId: asked.id },
    });
    expect(JSON.stringify(answered.map((message) => message.blocks))).toContain("Berlin");
    await hangUp(caller, call);
  });

  it("files one marker with a bounded transcript and one closing turn, once", async () => {
    const caller = await newCaller("Hangup");
    const call = await startCall(caller);
    const { session } = call;

    say(session, "u-1", "task-hello", "hello there");
    expect((await acked(session, "task-hello")).result.status).toBe("started");
    const total = 205;
    for (let index = 0; index < total; index += 1) {
      const event: LiveEvent = {
        type: "transcript",
        role: "assistant",
        itemId: `a-${index}`,
        text: index === total - 1 ? "x".repeat(5000) : `line ${index}`,
        final: true,
      };
      session.emit(event);
    }

    await hangUp(caller, call);
    await hangUp(caller, call);

    const markers = await prisma.message.findMany({
      where: { threadId: caller.threadId, clientNonce: `call:${call.callId}:marker` },
    });
    expect(markers).toHaveLength(1);
    const card = (markers[0]!.blocks as Array<Record<string, unknown>>).find(
      (block) => block.kind === "voice_call",
    ) as { transcript?: Array<{ role: string; text: string; at: string }> } | undefined;
    expect(card?.transcript).toHaveLength(200);
    expect(card?.transcript?.[0]?.text).toBe("line 5");
    expect(card?.transcript?.at(-1)?.text).toHaveLength(4096);
    expect(card?.transcript?.every((entry) => entry.role === "bot")).toBe(true);
    expect(await prisma.run.count({ where: { botId: caller.botId, trigger: "call_end" } })).toBe(1);
    expect(await callMessages(caller, call.callId)).toHaveLength(2);
  });

  it("ends the call when the voice connection is removed", async () => {
    const caller = await newCaller("Disconnect");
    const call = await startCall(caller);
    await rpc(app, caller.cookie, "voice/disconnect", { provider: "scripted" });
    await vi.waitFor(() => expect(call.session.closedWith).toBeDefined(), { timeout: 25_000 });
  }, 40_000);
});

const ACTIVE: string[] = ["queued", "running", "waiting_input", "waiting_takeover"];

async function signup(app: App, email: string, name: string) {
  const res = await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:5173" },
    body: JSON.stringify({ email, password: "password12", name }),
  });
  if (res.status >= 400) throw new Error(`signup failed ${res.status}: ${await res.text()}`);
  return sessionCookieHeader(res);
}

async function raw(app: App, cookie: string, procedure: string, body: unknown = {}) {
  return app.request(`/rpc/${procedure}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie, origin: "http://127.0.0.1:5173" },
    body: JSON.stringify({ json: body }),
  });
}

async function rpc<T>(app: App, cookie: string, procedure: string, body: unknown = {}): Promise<T> {
  const res = await raw(app, cookie, procedure, body);
  const text = await res.text();
  let parsed: { json?: T; error?: { message?: string } };
  try {
    parsed = JSON.parse(text) as typeof parsed;
  } catch {
    throw new Error(`${procedure} ${res.status}: ${text}`);
  }
  if (res.status >= 400 || parsed.error) {
    throw new Error(`${procedure} ${res.status}: ${parsed.error?.message ?? text}`);
  }
  return parsed.json as T;
}

async function waitForDatabase(pred: () => Promise<boolean>): Promise<void> {
  await vi.waitFor(
    async () => {
      if (!(await pred())) throw new Error("timeout waiting for database state");
    },
    { timeout: 20_000, interval: 25 },
  );
}
