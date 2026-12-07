import { afterEach, describe, expect, it, vi } from "vitest";
import { newClientId } from "../primitives/client-id.js";
import { callClientNonce, callIdFromClientNonce, isCallClientNonce } from "./call-nonce.js";

describe("call client nonce", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("round-trips the call id", () => {
    const nonce = callClientNonce("call-1");
    expect(isCallClientNonce(nonce)).toBe(true);
    expect(callIdFromClientNonce(nonce)).toBe("call-1");
  });

  it("stays unique per message within one call", () => {
    expect(callClientNonce("call-1")).not.toBe(callClientNonce("call-1"));
  });

  it("rejects a call id that would blur the nonce format", () => {
    expect(() => callClientNonce("call:1")).toThrow();
  });

  it("reads the id up to the unique suffix, not the first colon", () => {
    expect(callIdFromClientNonce("call:call:1:abc")).toBe("call:1");
    expect(callIdFromClientNonce("call:call-1")).toBeUndefined();
    expect(callIdFromClientNonce("call::abc")).toBeUndefined();
  });

  it("rejects plain nonces and other prefixed nonces", () => {
    for (const nonce of [null, undefined, "", "abc-123", "user-progress:run-1:0:x:y"]) {
      expect(isCallClientNonce(nonce)).toBe(false);
      expect(callIdFromClientNonce(nonce)).toBeUndefined();
    }
  });

  it("makes unique call ids without crypto.randomUUID", () => {
    vi.stubGlobal("crypto", undefined);
    const first = newClientId();
    expect(first).not.toContain(":");
    expect(newClientId()).not.toBe(first);
    expect(callIdFromClientNonce(callClientNonce(first))).toBe(first);
  });
});

describe("call client nonce with a suffix", () => {
  it("is deterministic and still reads back the call id", () => {
    const nonce = callClientNonce("call-1", "d-task_1");
    expect(nonce).toBe("call:call-1:d-task_1");
    expect(callClientNonce("call-1", "d-task_1")).toBe(nonce);
    expect(callIdFromClientNonce(nonce)).toBe("call-1");
  });

  it("hashes a suffix that would put a colon or odd characters in the nonce", () => {
    const nonce = callClientNonce("call-1", "tool:call/1");
    expect(callClientNonce("call-1", "tool:call/1")).toBe(nonce);
    expect(nonce).toMatch(/^call:call-1:[0-9a-f]{32}$/);
    expect(callIdFromClientNonce(nonce)).toBe("call-1");
    expect(callClientNonce("call-1", "tool:call/2")).not.toBe(nonce);
  });

  it("still refuses a call id with a colon", () => {
    expect(() => callClientNonce("call:1", "d-a")).toThrow();
  });
});
