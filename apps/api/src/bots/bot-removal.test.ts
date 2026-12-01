import type { createRepos } from "@rakazo/db";
import { SingleAssistantError } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createBotRemoval } from "./bot-removal.js";

const { destroyBot } = vi.hoisted(() => ({ destroyBot: vi.fn() }));
vi.mock("@rakazo/adapters", () => ({ destroyBot }));
vi.mock("@rakazo/db", () => ({
  requireSpaceOwner: vi.fn(),
  CHIEF_KIND: "chief",
  SingleAssistantError: class SingleAssistantError extends Error {},
}));

it("returns the transaction's removed group IDs without consulting a preview", async () => {
  const actor = {
    userId: "user-fixture",
    spaceId: "space-fixture",
    email: "fixture@example.test",
    isDeploymentOwner: false,
  };
  const bot = { id: "bot-fixture", ...actor };
  const result = { removedGroupIds: ["group-fixture"] };
  destroyBot.mockResolvedValueOnce(result);
  const repos = { getBot: vi.fn().mockResolvedValue(bot) };
  const remove = createBotRemoval(
    {} as RouterDeps,
    repos as unknown as ReturnType<typeof createRepos>,
  );
  await expect(remove(actor, bot.id, { deleteMemories: false })).resolves.toBe(result);
  expect(repos.getBot).toHaveBeenCalledWith(actor, bot.id, { includeArchived: true });
  expect(destroyBot).toHaveBeenCalledWith(
    expect.anything(),
    bot,
    expect.objectContaining({ userId: actor.userId, spaceId: actor.spaceId }),
    {
      deleteMemories: false,
    },
  );
});

it("refuses to remove the Chief of Staff", async () => {
  const actor = {
    userId: "user-fixture",
    spaceId: "space-fixture",
    email: "fixture@example.test",
    isDeploymentOwner: false,
  };
  destroyBot.mockClear();
  const repos = {
    getBot: vi.fn().mockResolvedValue({ id: "chief", userId: actor.userId, kind: "chief" }),
  };
  const remove = createBotRemoval(
    {} as RouterDeps,
    repos as unknown as ReturnType<typeof createRepos>,
  );
  await expect(remove(actor, "chief", { deleteMemories: false })).rejects.toBeInstanceOf(
    SingleAssistantError,
  );
  expect(destroyBot).not.toHaveBeenCalled();
});
