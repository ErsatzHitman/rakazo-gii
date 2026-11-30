import type { Actor, Bot } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import type { FirstBotDeps } from "./first-bot.js";
import { ensureFirstBot } from "./first-bot.js";

const { ensureChief } = vi.hoisted(() => ({ ensureChief: vi.fn() }));
vi.mock("@rakazo/db", () => ({ ensureChief }));

const actor: Actor = {
  userId: "user-1",
  spaceId: "space-1",
  email: "user@rakazo.test",
  isDeploymentOwner: false,
};

function fixture(chief: { botId: string; created: boolean }) {
  ensureChief.mockResolvedValue(chief);
  const deps = {
    prisma: {},
    getBot: vi.fn(async (_actor: Actor, botId: string) => ({ id: botId }) as Bot),
    introduce: vi.fn(async () => undefined),
    promptFocus: vi.fn(async () => undefined),
    consolidate: vi.fn(async () => undefined),
  };
  return { deps, run: () => ensureFirstBot(deps as unknown as FirstBotDeps, actor) };
}

describe("ensureFirstBot", () => {
  it("greets a Chief it just made, intro run first", async () => {
    const { deps, run } = fixture({ botId: "chief-new", created: true });
    await expect(run()).resolves.toEqual({ botId: "chief-new" });
    expect(deps.introduce).toHaveBeenCalledWith(actor, { id: "chief-new" });
    expect(deps.promptFocus).toHaveBeenCalledWith(actor, "chief-new");
    // The focus card checks for the intro run, so the run is committed first.
    expect(deps.introduce.mock.invocationCallOrder[0]).toBeLessThan(
      deps.promptFocus.mock.invocationCallOrder[0]!,
    );
  });

  it("leaves a Chief that was only found as it is, and folds other bots into it", async () => {
    const { deps, run } = fixture({ botId: "chief-old", created: false });
    await expect(run()).resolves.toEqual({ botId: "chief-old" });
    expect(deps.introduce).not.toHaveBeenCalled();
    expect(deps.promptFocus).not.toHaveBeenCalled();
    expect(deps.consolidate).toHaveBeenCalledWith(actor, "chief-old");
  });

  it("still returns the Chief when greeting or folding fails", async () => {
    const { deps, run } = fixture({ botId: "chief-new", created: true });
    deps.introduce.mockRejectedValue(new Error("queue down"));
    deps.promptFocus.mockRejectedValue(new Error("db down"));
    deps.consolidate.mockRejectedValue(new Error("archive failed"));
    await expect(run()).resolves.toEqual({ botId: "chief-new" });
  });
});
