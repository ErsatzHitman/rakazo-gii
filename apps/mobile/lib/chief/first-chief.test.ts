import { deferred } from "@rakazo/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import { askChief, forgetChiefRequests, needsChief } from "./first-chief";

afterEach(() => forgetChiefRequests());

const navigation = (bots = 0, spaces = 1): Parameters<typeof needsChief>[0] => ({
  current: { bots: Array.from({ length: bots }) },
  spaces: Array.from({ length: spaces }),
});

describe("needsChief", () => {
  it("asks only when a known Space lists no Chief of Staff", () => {
    expect(needsChief(navigation())).toBe(true);
    expect(needsChief(navigation(1))).toBe(false);
    expect(needsChief(navigation(0, 0))).toBe(false);
  });
});

describe("askChief", () => {
  it("asks once per Space, and a load meanwhile joins the asking", async () => {
    const answer = deferred<{ botId: string | null }>();
    const request = vi.fn(() => answer.promise);
    const first = askChief("space-1", request);
    const second = askChief("space-1", request);
    answer.resolve({ botId: "chief" });
    await expect(first).resolves.toBe("chief");
    await expect(second).resolves.toBe("chief");
    await expect(askChief("space-1", request)).resolves.toBe("chief");
    expect(request).toHaveBeenCalledOnce();
  });

  it("asks again after a failure that may pass, not after a refusal", async () => {
    const offline = new TypeError("Network request failed");
    const request = vi
      .fn<() => Promise<{ botId: string | null }>>()
      .mockRejectedValueOnce(offline)
      .mockResolvedValueOnce({ botId: null });
    await expect(askChief("space-1", request)).resolves.toBeNull();
    await expect(askChief("space-1", request)).resolves.toBeNull();
    await expect(askChief("space-1", request)).resolves.toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
  });
});
