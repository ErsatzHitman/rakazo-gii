import assert from "node:assert/strict";
import { test } from "node:test";
import { count } from "./ratchets/routine-reads-skip-tasks.mjs";

test("counts a routine read that names neither USER_ROUTINES nor taskKey", () => {
  const text = [
    "await prisma.routine.findMany({ where: { botId } });",
    "await prisma.routine.findMany({ where: { ...USER_ROUTINES, botId } });",
    "await tx.routine.findFirst({ where: { taskKey: { not: null } } });",
    "await prisma.routine.count({ where: scope });",
    "await prisma.routine.updateMany({ where: { botId } });",
  ].join("\n");
  assert.deepEqual(
    count(text).map((hit) => hit.line),
    [1, 4],
  );
});
