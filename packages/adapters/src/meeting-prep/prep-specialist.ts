import { createHash } from "node:crypto";
import { specialistNameKey } from "@rakazo/core";
import type { Prisma } from "@rakazo/db";
import { advisoryLock } from "../locks/advisory-lock.js";
import { PREP_TOOL_SCOPE } from "./prep-scope.js";
import { MEETING_SPECIALIST } from "./prep-specialist.prompt.js";

/** Use a stable owner-specific identity. A rename keeps it, retirement disables it, and
 * another member taking the display name never acquires the owner's calendar work. */
export async function prepSpecialist(
  tx: Prisma.TransactionClient,
  { spaceId, userId }: { spaceId: string; userId: string },
) {
  const id = `meeting:${createHash("sha256")
    .update(JSON.stringify([spaceId, userId]))
    .digest("hex")}`;
  const existing = await tx.specialistProfile.findFirst({
    where: { spaceId, userId, id },
    select: { id: true },
  });
  if (existing) return { id, created: false };
  await advisoryLock(tx, "prep_specialist", spaceId);
  const profiles = await tx.specialistProfile.findMany({
    where: { spaceId, OR: [{ id }, { retiredAt: null }] },
    select: { id: true, name: true },
  });
  if (profiles.some((profile) => profile.id === id)) return { id, created: false };
  const names = new Set(profiles.map((profile) => specialistNameKey(profile.name)));
  let name = MEETING_SPECIALIST.name;
  for (let suffix = 2; names.has(specialistNameKey(name)); suffix++) {
    name = `${MEETING_SPECIALIST.name} ${suffix}`;
  }
  const added = await tx.specialistProfile.createMany({
    data: [
      {
        ...MEETING_SPECIALIST,
        id,
        userId,
        spaceId,
        name,
        toolScope: [...PREP_TOOL_SCOPE, "read_email", "connector_reads"],
      },
    ],
    skipDuplicates: true,
  });
  // A concurrent profile edit took this name. The calendar check retries rather than
  // attaching the preparation to that profile or running it without a specialist.
  if (!added.count) throw new Error("Meeting specialist name changed during preparation.");
  return { id, created: true };
}
