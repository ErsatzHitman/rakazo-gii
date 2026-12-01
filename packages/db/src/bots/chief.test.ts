import { expect, it, vi } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { ensureChief, findChiefId, SingleAssistantError } from "./chief.js";

const actor = {
  userId: "user-1",
  spaceId: "space-1",
  email: "user@rakazo.test",
  isDeploymentOwner: false,
};

it("answers a Space that has its Chief with one read and no transaction", async () => {
  const findFirst = vi.fn(async () => ({ id: "chief-1", archivedAt: null }));
  const prisma = { bot: { findFirst }, $transaction: vi.fn() } as unknown as PrismaClient;
  await expect(ensureChief(prisma, actor)).resolves.toEqual({ botId: "chief-1", created: false });
  expect(findFirst).toHaveBeenCalledTimes(1);
  expect(findFirst).toHaveBeenCalledWith(
    expect.objectContaining({ where: { spaceId: "space-1", kind: "chief" } }),
  );
  expect(prisma.$transaction).not.toHaveBeenCalled();
});

it("finds a live Chief by Space and kind", async () => {
  const findFirst = vi.fn(async () => null);
  await expect(findChiefId({ bot: { findFirst } } as never, "space-1")).resolves.toBeNull();
  expect(findFirst).toHaveBeenCalledWith(
    expect.objectContaining({ where: { spaceId: "space-1", kind: "chief", archivedAt: null } }),
  );
});

it("refuses with a stable code the apps can switch on", () => {
  expect(new SingleAssistantError()).toMatchObject({ kind: "FORBIDDEN", code: "single_assistant" });
});
