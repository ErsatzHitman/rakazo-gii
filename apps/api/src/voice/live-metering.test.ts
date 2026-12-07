import type { Actor } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import type * as Database from "@rakazo/db";
import {
  admitSpeech,
  extendSpeechReservation,
  recordSpeechProviderRequest,
  remainingSpeechAllowance,
  settleSpeech,
} from "@rakazo/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LivePrice } from "../calls/live/live-seams.js";
import { createLiveMeter, LIVE_BLOCK_SECONDS, liveBlockMicros } from "./live-metering.js";

vi.mock("@rakazo/db", async (original) => ({
  ...(await original<typeof Database>()),
  admitSpeech: vi.fn(),
  extendSpeechReservation: vi.fn(),
  recordSpeechProviderRequest: vi.fn(async () => undefined),
  remainingSpeechAllowance: vi.fn(async () => null),
  settleSpeech: vi.fn(async () => undefined),
}));

const NOW = Date.UTC(2027, 0, 1);
const actor = { userId: "user-1", spaceId: "space-1" } as Actor;
const price: LivePrice = {
  model: "live-model",
  unit: "seconds",
  microsPerUnit: 100,
  startupSeconds: 3,
  blockSeconds: LIVE_BLOCK_SECONDS,
  source: "https://pricing.example/live",
  version: "test-v1",
};
const tx = { fake: "transaction" };

function setup() {
  const jobs = {
    enqueue: vi.fn(async () => undefined),
    enqueueIn: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
  };
  const meter = createLiveMeter({
    prisma: { fake: "prisma" } as never,
    jobs,
    now: () => NOW,
  });
  return { jobs, meter };
}
const options = {
  callId: "call-1",
  sessionId: "session-1",
  provider: "scripted",
  price,
  maxSeconds: 1800,
};

beforeEach(() => {
  vi.mocked(admitSpeech).mockReset();
  vi.mocked(admitSpeech).mockImplementation(
    async (_prisma, _scope, _provider, _op, _price, after) => {
      await after?.(tx as never, "cost-1");
      return "cost-1" as never;
    },
  );
  vi.mocked(extendSpeechReservation).mockReset().mockResolvedValue(true);
  vi.mocked(recordSpeechProviderRequest).mockClear();
  vi.mocked(settleSpeech).mockReset().mockResolvedValue(undefined);
  vi.mocked(remainingSpeechAllowance).mockReset().mockResolvedValue(null);
});

describe("live metering admission", () => {
  it("reserves one block and queues the backup settle in the same call", async () => {
    const { meter, jobs } = setup();
    const handle = await meter.admit(actor, options);

    expect(admitSpeech).toHaveBeenCalledWith(
      expect.anything(),
      { userId: "user-1", spaceId: "space-1", callId: "call-1" },
      "scripted",
      "live",
      {
        model: "live-model",
        unit: "seconds",
        microsPerUnit: 100,
        maxRequestMicros: 100 * LIVE_BLOCK_SECONDS,
        source: "https://pricing.example/live",
        version: "test-v1",
      },
      expect.any(Function),
    );
    expect(jobs.enqueueIn).toHaveBeenCalledOnce();
    expect(jobs.enqueueIn).toHaveBeenCalledWith(tx, {
      name: "live.settle",
      payload: { speechCostId: "cost-1", userId: "user-1", spaceId: "space-1", maxSeconds: 1800 },
      availableAt: new Date(NOW + (1800 + 90) * 1000),
      replaceKey: "live.settle:cost-1",
      maxAttempts: 5,
    });
    expect(handle.id).toBe("cost-1");
  });

  it("reserves at the dearer rate when standby costs more, and by a ceiling for tokens", () => {
    expect(liveBlockMicros({ ...price, standbyMicrosPerUnit: 150 })).toBe(150 * LIVE_BLOCK_SECONDS);
    expect(liveBlockMicros({ ...price, unit: "tokens", microsPerUnit: 2 })).toBeGreaterThan(
      2 * LIVE_BLOCK_SECONDS,
    );
  });

  it.each([
    ["no rate", { microsPerUnit: 0 }],
    ["a negative rate", { microsPerUnit: -1 }],
    ["a rate that is not a number", { microsPerUnit: Number.NaN }],
    ["no model", { model: "" }],
    ["an empty block", { blockSeconds: 0 }],
  ])("refuses a price with %s, before reserving anything", async (_name, override) => {
    const { meter } = setup();
    const bad = { ...price, ...override };
    expect(await meter.canAdmit(actor, bad)).toBe(false);
    await expect(meter.admit(actor, { ...options, price: bad })).rejects.toThrow("pricing");
    expect(admitSpeech).not.toHaveBeenCalled();
  });

  it("can admit when the allowance is unlimited or covers a block, and not when it is short", async () => {
    const { meter } = setup();
    expect(await meter.canAdmit(actor, price)).toBe(true);
    vi.mocked(remainingSpeechAllowance).mockResolvedValue(BigInt(100 * LIVE_BLOCK_SECONDS));
    expect(await meter.canAdmit(actor, price)).toBe(true);
    vi.mocked(remainingSpeechAllowance).mockResolvedValue(BigInt(100 * LIVE_BLOCK_SECONDS - 1));
    expect(await meter.canAdmit(actor, price)).toBe(false);
  });
});

describe("live metering extension", () => {
  it("reserves another block, and says no when the allowance refuses", async () => {
    const { meter } = setup();
    const handle = await meter.admit(actor, options);
    expect(await handle.extend()).toBe(true);
    expect(extendSpeechReservation).toHaveBeenCalledWith(
      expect.anything(),
      "cost-1",
      100 * LIVE_BLOCK_SECONDS,
    );
    expect(handle).toMatchObject({ reservedSeconds: 2 * LIVE_BLOCK_SECONDS });
    vi.mocked(extendSpeechReservation).mockResolvedValue(false);
    expect(await handle.extend()).toBe(false);
    expect(handle).toMatchObject({ reservedSeconds: 2 * LIVE_BLOCK_SECONDS });
  });

  it("reserves one block for two callers asking at once", async () => {
    const { meter } = setup();
    const handle = await meter.admit(actor, options);
    const gate = deferred<boolean>();
    vi.mocked(extendSpeechReservation).mockReturnValue(gate.promise);
    const first = handle.extend();
    const second = handle.extend();
    gate.resolve(true);
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(extendSpeechReservation).toHaveBeenCalledOnce();
  });
});

describe("live metering settlement", () => {
  it("settles on the provider's seconds and cancels the backup job", async () => {
    const { meter, jobs } = setup();
    const handle = await meter.admit(actor, options);
    await handle.opened("provider-session-1");
    expect(recordSpeechProviderRequest).toHaveBeenCalledWith(
      expect.anything(),
      "cost-1",
      "provider-session-1",
    );

    await handle.settle({ seconds: 95.5 }, 60);

    expect(settleSpeech).toHaveBeenCalledWith(
      expect.anything(),
      "cost-1",
      { model: "live-model", unit: "seconds", units: 95.5 },
      "provider-session-1",
    );
    expect(jobs.cancel).toHaveBeenCalledWith("live.settle:cost-1");
  });

  it("counts the provider's startup when it reports no usage", async () => {
    const { meter } = setup();
    const handle = await meter.admit(actor, options);
    await handle.opened("provider-session-1");
    await handle.settle(undefined, 40);
    expect(settleSpeech).toHaveBeenCalledWith(
      expect.anything(),
      "cost-1",
      { model: "live-model", unit: "seconds", units: 43 },
      "provider-session-1",
    );
  });

  it("charges nothing for a call whose provider session never opened", async () => {
    const { meter, jobs } = setup();
    const handle = await meter.admit(actor, options);
    await handle.settle(undefined, 2);
    expect(settleSpeech).toHaveBeenCalledWith(
      expect.anything(),
      "cost-1",
      { model: "live-model", unit: "seconds", units: 0 },
      undefined,
    );
    expect(jobs.cancel).toHaveBeenCalledOnce();
  });

  it("weights standby seconds by their own rate", async () => {
    const { meter } = setup();
    const handle = await meter.admit(actor, {
      ...options,
      price: { ...price, standbyMicrosPerUnit: 25 },
    });
    await handle.settle({ seconds: 100, activeSeconds: 60, pausedSeconds: 40 }, 100);
    expect(settleSpeech).toHaveBeenCalledWith(
      expect.anything(),
      "cost-1",
      { model: "live-model", unit: "seconds", units: 70 },
      undefined,
    );
  });

  it("settles a token-priced call as tokens, which keeps its reservation", async () => {
    const { meter } = setup();
    const handle = await meter.admit(actor, {
      ...options,
      price: { ...price, unit: "tokens", microsPerUnit: 2 },
    });
    await handle.settle({ seconds: 30, inputTokens: 100, outputTokens: 50 }, 30);
    expect(settleSpeech).toHaveBeenCalledWith(
      expect.anything(),
      "cost-1",
      { model: "live-model", unit: "tokens", units: 150 },
      undefined,
    );
  });

  it("settles once however often it is asked", async () => {
    const { meter, jobs } = setup();
    const handle = await meter.admit(actor, options);
    await Promise.all([handle.settle({ seconds: 10 }, 10), handle.settle({ seconds: 99 }, 99)]);
    await handle.settle({ seconds: 7 }, 7);
    expect(settleSpeech).toHaveBeenCalledOnce();
    expect(settleSpeech).toHaveBeenCalledWith(
      expect.anything(),
      "cost-1",
      expect.objectContaining({ units: 10 }),
      undefined,
    );
    expect(jobs.cancel).toHaveBeenCalledOnce();
  });

  it("moves the backup job up when settling fails, and settles on a retry", async () => {
    const { meter, jobs } = setup();
    const handle = await meter.admit(actor, options);
    vi.mocked(settleSpeech).mockRejectedValueOnce(new Error("database unavailable"));

    await expect(handle.settle({ seconds: 10 }, 10)).rejects.toThrow("database unavailable");
    expect(jobs.cancel).not.toHaveBeenCalled();
    expect(jobs.enqueue).toHaveBeenCalledWith({
      name: "live.settle",
      payload: { speechCostId: "cost-1", userId: "user-1", spaceId: "space-1", maxSeconds: 1800 },
      availableAt: new Date(NOW),
      replaceKey: "live.settle:cost-1",
      maxAttempts: 5,
    });

    await handle.settle({ seconds: 10 }, 10);
    expect(settleSpeech).toHaveBeenCalledTimes(2);
    expect(jobs.cancel).toHaveBeenCalledOnce();
  });
});
