import type { ConnectedConnector } from "@rakazo/adapter-kit";
import { createAdapterContext, MAIL_BODY_MAX } from "@rakazo/adapter-kit";
import { deferred } from "@rakazo/core/test-async";
import { describe, expect, it, vi } from "vitest";
import { connectedMailProvider, executeConnectedInbox, executeConnectedMail } from "./mail.js";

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

  it("keeps the other people's mail when one address hits an outage, and fails on anything else", async () => {
    const outage = Object.assign(new Error("Timeout"), { status: 408, headers: {} });
    const addresses = ["a@x.test", "b@x.test", "c@x.test"];
    const proxy = vi.fn(async (request: Request) => {
      if (JSON.stringify(request.parameters).includes("b@x.test")) throw outage;
      return { status: 200, data: { value: [message("m", 1, "a@x.test")] } };
    });
    const result = await executeConnectedMail(proxy, outlook, { ...lookup, addresses }, now);
    expect(result).toMatchObject({ status: "ok" });
    expect((result as { messages: unknown[] }).messages).toHaveLength(2);
    await expect(
      executeConnectedMail(
        vi.fn(async () => {
          throw new Error("bug");
        }),
        outlook,
        { ...lookup, addresses },
        now,
      ),
    ).rejects.toThrow("bug");
  });

  it("asks Graph for at most four addresses at once", async () => {
    const holds = Array.from({ length: 5 }, () => deferred<{ status: number; data: unknown }>());
    const proxy = vi.fn((_request: Request) => holds[proxy.mock.calls.length - 1]!.promise);
    const addresses = holds.map((_hold, index) => `p${index}@x.test`);
    const result = executeConnectedMail(proxy, outlook, { ...lookup, addresses }, now);
    await vi.waitFor(() => expect(proxy).toHaveBeenCalledTimes(4));
    holds[0]!.resolve({ status: 200, data: { value: [] } });
    await vi.waitFor(() => expect(proxy).toHaveBeenCalledTimes(5));
    for (const hold of holds.slice(1)) hold.resolve({ status: 200, data: { value: [] } });
    await expect(result).resolves.toMatchObject({ status: "ok" });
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

describe("the last day of inbox mail", () => {
  const inboxMessage = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    subject: `Subject ${id}`,
    from: { emailAddress: { name: "Ana", address: "ana@example.test" } },
    receivedDateTime: new Date(now.getTime() - 3_600_000).toISOString(),
    isRead: false,
    importance: "high",
    bodyPreview: `<p>${"Hello ".repeat(60)}</p>`,
    inferenceClassification: "focused",
    ...extra,
  });
  const read = (value: unknown[], total = 2, status = 200) => {
    const proxy = vi.fn(async (_request: Request) => ({ status, data: { value } }));
    return { proxy, result: executeConnectedInbox(proxy, outlook, { sinceMs: day, total }, now) };
  };

  it("asks the inbox folder for the newest messages since then, with a preview and no body", async () => {
    const { proxy, result } = read([inboxMessage("a")]);
    await result;
    const request = proxy.mock.calls[0]![0];
    expect(request.endpoint).toBe("https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages");
    const named = Object.fromEntries(
      (request.parameters ?? []).map(({ name, value }) => [name, value]),
    );
    expect(named).toMatchObject({
      $filter: `receivedDateTime ge ${new Date(now.getTime() - day).toISOString()}`,
      $orderby: "receivedDateTime desc",
      $top: 3,
    });
    expect(String(named.$select).split(",")).toEqual(
      expect.arrayContaining(["bodyPreview", "importance", "inferenceClassification"]),
    );
    expect(String(named.$select)).not.toMatch(/(^|,)body(,|$)/u);
  });

  it("reads the mailbox's own signals, cuts the preview to plain text, and says when there is more", async () => {
    const { result } = read([
      inboxMessage("a"),
      inboxMessage("b", { importance: "normal", isRead: true, inferenceClassification: "other" }),
      inboxMessage("c"),
    ]);
    const answer = await result;
    if (answer.status !== "ok") throw new Error("expected ok");
    expect(answer.more).toBe(true);
    expect(answer.messages).toHaveLength(2);
    expect(answer.messages[0]).toMatchObject({
      fromName: "Ana",
      fromAddress: "ana@example.test",
      unread: true,
      important: true,
      focused: true,
    });
    expect(answer.messages[0]?.preview).toHaveLength(200);
    expect(answer.messages[0]?.preview).not.toContain("<");
    expect(answer.messages[1]).toMatchObject({ unread: false, important: false, focused: false });
  });

  it("asks for plain-text bodies and the conversation only when bodies are wanted", async () => {
    const proxy = vi.fn(async (_request: Request) => ({ status: 200, data: { value: [] } }));
    await executeConnectedInbox(proxy, outlook, { sinceMs: day, total: 2, bodies: true }, now);
    const request = proxy.mock.calls[0]![0];
    expect(request.parameters).toContainEqual({
      in: "header",
      name: "Prefer",
      value: 'outlook.body-content-type="text"',
    });
    const select = request.parameters?.find(({ name }) => name === "$select")?.value;
    expect(String(select).split(",")).toEqual(expect.arrayContaining(["body", "conversationId"]));

    const plain = read([inboxMessage("a")]);
    await plain.result;
    expect(
      plain.proxy.mock.calls[0]![0].parameters?.some(({ in: place }) => place === "header"),
    ).toBe(false);
  });

  it("maps a body to cleaned plain text cut to the limit, with its conversation as the thread", async () => {
    const content = `<style>p{color:red}</style><p>Meet at 10 AM</p>


<p>Send <b>slides</b></p>${"x".repeat(MAIL_BODY_MAX)}`;
    const proxy = vi.fn(async (_request: Request) => ({
      status: 200,
      data: {
        value: [
          inboxMessage("a", { body: { contentType: "html", content }, conversationId: "conv-1" }),
          inboxMessage("b"),
        ],
      },
    }));
    const answer = await executeConnectedInbox(
      proxy,
      outlook,
      { sinceMs: day, total: 5, bodies: true },
      now,
    );
    if (answer.status !== "ok") throw new Error("expected ok");
    const [first, second] = answer.messages;
    expect(first?.thread).toBe("conv-1");
    expect(first?.body).toHaveLength(MAIL_BODY_MAX);
    expect(first?.body?.startsWith("Meet at 10 AM\n\nSend slides\nxxx")).toBe(true);
    expect(second).toMatchObject({ body: "" });
    expect(second).not.toHaveProperty("thread");
  });

  it("leaves no markup behind when a tag hides inside another", async () => {
    const content = "Hi <scr<script></script>ipt>alert(1)</script> and <<!-- x -->!-- note -->";
    const proxy = vi.fn(async (_request: Request) => ({
      status: 200,
      data: { value: [inboxMessage("a", { body: { contentType: "html", content } })] },
    }));
    const answer = await executeConnectedInbox(
      proxy,
      outlook,
      { sinceMs: day, total: 5, bodies: true },
      now,
    );
    if (answer.status !== "ok") throw new Error("expected ok");
    expect(answer.messages[0]?.body).not.toMatch(/<script|<!--/iu);
  });

  it("leaves body and thread off a listing that did not ask for them", async () => {
    const { result } = read([
      inboxMessage("a", { body: { content: "Full body" }, conversationId: "conv-1" }),
    ]);
    const answer = await result;
    if (answer.status !== "ok") throw new Error("expected ok");
    expect(answer.messages[0]).not.toHaveProperty("body");
    expect(answer.messages[0]).not.toHaveProperty("thread");
  });

  it("separates a refused account from an unusable answer", async () => {
    await expect(read([], 2, 401).result).resolves.toEqual({ status: "denied" });
    await expect(read([], 2, 500).result).resolves.toEqual({ status: "unavailable" });
    await expect(
      executeConnectedInbox(
        vi.fn(async () => ({ status: 200, data: { value: "nope" } })),
        outlook,
        { sinceMs: day, total: 2 },
        now,
      ),
    ).resolves.toEqual({ status: "unavailable" });
  });
});
