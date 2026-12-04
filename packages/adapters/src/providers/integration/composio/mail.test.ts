import type { ConnectedConnector } from "@rakazo/adapter-kit";
import { createAdapterContext } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { connectedMailProvider, executeConnectedMail } from "./mail.js";

const outlook: ConnectedConnector = {
  id: "account-1",
  connectorId: "composio",
  externalId: "outlook",
  displayName: "Work",
  providerRef: "ref-1",
};
type Request = Parameters<Parameters<typeof executeConnectedMail>[0]>[0];
const now = new Date("2026-12-04T09:00:00.000Z");
const day = 86_400_000;
const lookup = { addresses: ["ana@example.test"], perAddress: 2, total: 3, sinceMs: 90 * day };
const message = (id: string, daysAgo: number, from = "ana@example.test") => ({
  id,
  subject: `Subject ${id}`,
  from: { emailAddress: { address: from } },
  receivedDateTime: new Date(now.getTime() - daysAgo * day).toISOString(),
});

describe("recent mail with named people", () => {
  it("keeps the newest few per address in either server order, drops old ones, and returns no bodies", async () => {
    const value = [
      message("old", 120),
      message("a", 5),
      message("c", 1, "me@example.test"),
      message("b", 3),
    ];
    for (const ordered of [value, [...value].reverse()]) {
      const proxy = vi.fn(async () => ({ status: 200, data: { value: ordered } }));
      const result = await executeConnectedMail(proxy, outlook, lookup, now);
      expect(result).toMatchObject({ status: "ok" });
      const messages = (result as { messages: Array<{ id: string; fromThem: boolean }> }).messages;
      expect(messages.map(({ id, fromThem }) => [id, fromThem])).toEqual([
        ["c", false],
        ["b", true],
      ]);
      expect(JSON.stringify(result)).not.toContain("body");
    }
  });

  it("asks Graph for one participant at a time and sends no ordering or filter beside the search", async () => {
    const proxy = vi.fn(async (_request: Request) => ({ status: 200, data: { value: [] } }));
    await executeConnectedMail(
      proxy,
      outlook,
      { ...lookup, addresses: ["a@x.test", "b@x.test"] },
      now,
    );
    expect(proxy).toHaveBeenCalledTimes(2);
    const request = proxy.mock.calls[0]![0];
    expect(request.endpoint).toBe("https://graph.microsoft.com/v1.0/me/messages");
    const names = (request.parameters ?? []).map((parameter) => parameter.name);
    expect(names.sort()).toEqual(["$search", "$select", "$top"]);
    expect(request.parameters).toContainEqual({
      in: "query",
      name: "$search",
      value: '"participants:a@x.test"',
    });
  });

  it("never puts an address that is not a plain one into the search", async () => {
    const proxy = vi.fn(async (_request: Request) => ({ status: 200, data: { value: [] } }));
    await executeConnectedMail(
      proxy,
      outlook,
      { ...lookup, addresses: ['a@x.test" OR "b', "no-at-sign", "ok@x.test"] },
      now,
    );
    expect(proxy).toHaveBeenCalledTimes(1);
  });

  it("separates a refused account from an unusable answer", async () => {
    const answer = (status: number, data: unknown = {}) =>
      executeConnectedMail(
        vi.fn(async () => ({ status, data })),
        outlook,
        lookup,
        now,
      );
    await expect(answer(403)).resolves.toEqual({ status: "denied" });
    await expect(answer(500)).resolves.toEqual({ status: "unavailable" });
    await expect(answer(200, { value: "nope" })).resolves.toEqual({ status: "unavailable" });
  });

  it("serves Outlook only, and names the tool and connector its owner's rules may match", () => {
    const provider = connectedMailProvider(async () => undefined);
    expect(provider.supportsMail(outlook)).toBe(true);
    expect(provider.supportsMail({ ...outlook, externalId: "gmail" })).toBe(false);
    expect(provider.policy(outlook)).toEqual({
      aliases: ["OUTLOOK_LIST_MESSAGES"],
      connectorKind: "outlook",
    });
  });

  it("reports an account Composio no longer lists as unavailable", async () => {
    const provider = connectedMailProvider(async () => undefined);
    const context = createAdapterContext({ spaceId: "space", userId: "user" }, "bot", "operation");
    await expect(provider.recentWithPeople(outlook, lookup, context)).resolves.toEqual({
      status: "unavailable",
    });
  });
});
