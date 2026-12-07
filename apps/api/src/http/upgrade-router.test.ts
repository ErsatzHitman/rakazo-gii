import type { IncomingMessage } from "node:http";
import { PassThrough } from "node:stream";
import { USER_DEVICE_CONNECT_PATH } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import { createUpgradeRouter } from "./upgrade-router.js";

const request = (url: string) => ({ url }) as IncomingMessage;
const head = Buffer.alloc(0);

describe("upgrade router", () => {
  it("hands each path to its own listener, query and all", () => {
    const device = vi.fn();
    const relay = vi.fn();
    const route = createUpgradeRouter({ [USER_DEVICE_CONNECT_PATH]: device, "/relay": relay });
    const socket = new PassThrough();

    route(request(`${USER_DEVICE_CONNECT_PATH}?v=1`), socket, head);
    route(request("/relay"), socket, head);

    expect(device).toHaveBeenCalledOnce();
    expect(device).toHaveBeenCalledWith(
      expect.objectContaining({ url: `${USER_DEVICE_CONNECT_PATH}?v=1` }),
      socket,
      head,
    );
    expect(relay).toHaveBeenCalledOnce();
  });

  it("answers every other path 404 and survives a client reset afterwards", () => {
    const listener = vi.fn();
    const route = createUpgradeRouter({ "/known": listener });
    const socket = new PassThrough();
    const written: Buffer[] = [];
    socket.on("data", (chunk: Buffer) => written.push(chunk));

    route(request("/known/../other"), socket, head);
    route(request("/knownx"), socket, head);

    expect(listener).not.toHaveBeenCalled();
    expect(Buffer.concat(written).toString()).toContain("HTTP/1.1 404 Not Found");
    expect(() => socket.emit("error", new Error("reset by peer"))).not.toThrow();
  });
});
