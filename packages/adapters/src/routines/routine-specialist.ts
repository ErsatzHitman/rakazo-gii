import type { PrismaClient } from "@rakazo/db";
import { findSpecialistProfileByName } from "@rakazo/db";

export type SpecialistAssignment = {
  specialist?: string;
  /** The identity that was reviewed, so another profile cannot take its name and the work. */
  specialistPin?: string;
};

export function assignmentFields(args: Record<string, unknown>): SpecialistAssignment {
  const specialist = String(args.specialist ?? "").trim();
  return specialist
    ? {
        specialist,
        ...(typeof args.specialistPin === "string" ? { specialistPin: args.specialistPin } : {}),
      }
    : {};
}

export async function scheduleSpecialist(
  prisma: Pick<PrismaClient, "specialistProfile">,
  input: SpecialistAssignment & { spaceId: string; userId: string; inChat?: boolean },
): Promise<{ profile: { id: string; name: string } | undefined } | { error: string }> {
  if (!input.specialist) return { profile: undefined };
  if (input.inChat) return { error: "A specialist runs independently. Set inChat to false." };
  const profile = await findSpecialistProfileByName(prisma, input.spaceId, input.specialist);
  if (!profile || profile.userId !== input.userId) {
    return {
      error: "Choose an active specialist created for this owner. Use find_specialist to check.",
    };
  }
  if (input.specialistPin && profile.id !== input.specialistPin) {
    return { error: "The specialist changed since approval. Check the assignment and try again." };
  }
  return { profile };
}

export async function scheduleSpecialistNames(
  prisma: Pick<PrismaClient, "specialistProfile">,
  spaceId: string,
  rows: readonly { specialistProfileId: string | null }[],
) {
  const ids = rows.flatMap((row) => (row.specialistProfileId ? [row.specialistProfileId] : []));
  const profiles = ids.length
    ? await prisma.specialistProfile.findMany({
        where: { spaceId, id: { in: ids } },
        select: { id: true, name: true, retiredAt: true },
      })
    : [];
  return new Map(profiles.map((profile) => [profile.id, profile]));
}
