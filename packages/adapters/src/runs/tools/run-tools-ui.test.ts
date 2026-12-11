import type { MessageBlock, UiSurface } from "@rakazo/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRIP_PLANNER_SURFACE } from "../../runtime/scripted-ui-demo.js";
import { UI_TOOL_GUIDE } from "../../tools/builtin-ui.prompt.js";

const publishMessage = vi.fn();
vi.mock("../assembly/run-messages.js", async (importActual) => ({
  ...(await importActual<typeof import("../assembly/run-messages.js")>()),
  publishMessage: (...args: unknown[]) => publishMessage(...args),
}));
const appendEvent = vi.fn(async (..._args: unknown[]) => ({ seq: 7 }));
vi.mock("@rakazo/db", async (importActual) => ({
  ...(await importActual<typeof import("@rakazo/db")>()),
  appendEventInTransaction: (...args: unknown[]) => appendEvent(...args),
}));

const { uiTools } = await import("./run-tools-ui.js");
const { parseUiSurface } = await import("@rakazo/contracts");

const surface = (parseUiSurface(TRIP_PLANNER_SURFACE) as { surface: UiSurface }).surface;

function context(blocks: unknown[] | null, secrets: string[] = []) {
  const message = blocks && { id: "m-1", blocks, botId: "bot-1" };
  const update = vi.fn(async () => undefined);
  const tx = {
    $queryRaw: vi.fn(async () => []),
    message: { findFirst: vi.fn(async () => message), update },
  };
  const notify = vi.fn(async () => undefined);
  const ctx = {
    deps: {
      prisma: { $transaction: async (work: (client: unknown) => unknown) => work(tx) },
      events: { notify },
    },
    run: { id: "run-1", spaceId: "space-1", threadId: "t-1", botId: "bot-1" },
    secrets,
  } as never;
  return { ctx, update, notify };
}

const call = (args: Record<string, unknown>) =>
  ({ args, finish: (result: unknown) => result }) as never;
const show = (ctx: never, args: Record<string, unknown>) => uiTools.show_ui!(ctx, call(args));

describe("show_ui", () => {
  beforeEach(() => {
    publishMessage.mockReset();
    appendEvent.mockClear();
  });

  it("publishes a valid surface as a ui block and returns its message id", async () => {
    publishMessage.mockResolvedValueOnce({ id: "m-9" });
    const { ctx } = context(null);
    expect(await show(ctx, { ...TRIP_PLANNER_SURFACE })).toEqual({ ok: true, messageId: "m-9" });
    expect(publishMessage).toHaveBeenCalledWith(expect.anything(), expect.anything(), "bot", [
      { kind: "ui", surface },
    ]);
  });

  it("returns the problems of an invalid surface and shows nothing", async () => {
    const { ctx } = context(null);
    const result = (await show(ctx, {
      root: "root",
      components: [{ id: "root", type: "Column", children: ["missing"] }],
    })) as { error: string; issues: string[] };
    expect(result.issues).toContain('root: no component has id "missing"');
    expect(publishMessage).not.toHaveBeenCalled();
  });

  it("redacts the run's secrets from every string it shows", async () => {
    publishMessage.mockResolvedValueOnce({ id: "m-9" });
    const { ctx } = context(null, ["hunter2-secret"]);
    await show(ctx, {
      root: "t",
      components: [{ id: "t", type: "Text", text: "token hunter2-secret" }],
    });
    const [block] = publishMessage.mock.calls[0]![3] as { surface: UiSurface }[];
    expect(JSON.stringify(block)).not.toContain("hunter2-secret");
  });

  it("returns the guide for help, and it describes a surface that is valid", async () => {
    const { ctx } = context(null);
    expect(await show(ctx, { help: true })).toEqual({ guide: UI_TOOL_GUIDE });
    const example = UI_TOOL_GUIDE.slice(UI_TOOL_GUIDE.indexOf("## Example") + "## Example".length);
    expect(parseUiSurface(JSON.parse(example)).issues).toBeUndefined();
  });

  describe("changing a surface", () => {
    const sent = {
      action: "book",
      values: { "/trip/city": "porto", "/trip/nights": 5 },
      at: "2026-01-01T00:00:00.000Z",
    };

    it("patches the stored block, keeps the sent values and makes it interactive again", async () => {
      const { ctx, update, notify } = context([{ kind: "ui", surface, submitted: sent }]);
      const result = await show(ctx, {
        messageId: "m-1",
        components: [{ id: "total", type: "Text", text: "Changed" }],
      });
      expect(result).toEqual({ ok: true, messageId: "m-1" });
      const stored = (update.mock.calls[0] as unknown as [{ data: { blocks: MessageBlock[] } }])[0]
        .data.blocks;
      const [block] = stored as Extract<MessageBlock, { kind: "ui" }>[];
      expect(block?.submitted).toBeUndefined();
      expect(block?.surface.data).toMatchObject({ trip: { city: "porto", nights: 5 } });
      expect(block?.surface.components.find((component) => component.id === "total")).toMatchObject(
        { text: "Changed" },
      );
      expect(appendEvent).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ type: "thread.message.updated", runId: "run-1" }),
      );
      expect(notify).toHaveBeenCalledWith("t-1", 7);
    });

    it("returns the problems of a patch that breaks the surface and writes nothing", async () => {
      const { ctx, update } = context([{ kind: "ui", surface }]);
      const result = (await show(ctx, { messageId: "m-1", removeComponents: ["city"] })) as {
        issues: string[];
      };
      expect(result.issues).toContain('root: no component has id "city"');
      expect(update).not.toHaveBeenCalled();
    });

    it("says so when no interface in this chat has that message id", async () => {
      const { ctx, update } = context([{ kind: "text", text: "hello" }]);
      expect(await show(ctx, { messageId: "m-1", title: "New" })).toMatchObject({
        error: expect.stringContaining("No interface"),
      });
      expect(update).not.toHaveBeenCalled();
    });
  });
});
