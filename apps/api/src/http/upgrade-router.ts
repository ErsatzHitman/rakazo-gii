import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { getLogger } from "@rakazo/logging";

/** A Node `upgrade` listener. */
export type UpgradeListener = (request: IncomingMessage, socket: Duplex, head: Buffer) => void;

/**
 * One `upgrade` listener over several paths: each request goes to the listener registered for its
 * pathname, and every other path is answered 404. A listener owns the socket from then on,
 * including the error guard it needs while it waits on a lookup; the refusal here keeps one, so a
 * client reset after it never crashes the process.
 */
export function createUpgradeRouter(
  routes: Readonly<Record<string, UpgradeListener>>,
): UpgradeListener {
  const known = new Map(Object.entries(routes));
  return (request, socket, head) => {
    const route = known.get(new URL(request.url ?? "/", "http://upgrade").pathname);
    if (route) return route(request, socket, head);
    socket.on("error", (error) => getLogger().warn("upgrade socket error", { error }));
    socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
  };
}
