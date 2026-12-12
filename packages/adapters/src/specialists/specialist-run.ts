import { findSkillByName } from "@rakazo/core";
import type { PrismaClient, SpecialistProfileRecord } from "@rakazo/db";
import { findSpecialistProfileByName, readSpecialistProfile } from "@rakazo/db";
import { listAgentSkillRecords } from "../tools/skill-tools.js";

/** A saved specialist as a run starts it: the profile it read and the skills it loads. */
export type SpecialistForRun = {
  profile: SpecialistProfileRecord;
  skills: Array<{ name: string; content: string }>;
  /** Skills the profile lists that this member no longer has. */
  missingSkills: string[];
};

export const specialistNotFoundForRun = (name: string) =>
  `No saved specialist named ${name}. Call find_specialist to see the saved ones, or run_subagent without specialist for a one-off.`;

/** Resolve a durable assignment by id, so a rename is safe and a replacement never takes over. */
async function assignedProfile(
  prisma: PrismaClient,
  scope: { spaceId: string; userId: string },
  id: string,
) {
  const row = await prisma.specialistProfile.findFirst({
    where: { id, ...scope, retiredAt: null },
  });
  return row ? readSpecialistProfile(row) : null;
}

/** Load skills now, so the run keeps what it started with. */
export async function loadSpecialistForRun(
  prisma: PrismaClient,
  scope: { spaceId: string; userId: string },
  target: string | { id: string },
): Promise<SpecialistForRun | { error: string }> {
  const profile =
    typeof target === "string"
      ? await findSpecialistProfileByName(prisma, scope.spaceId, target)
      : await assignedProfile(prisma, scope, target.id);
  if (!profile)
    return {
      error:
        typeof target === "string"
          ? specialistNotFoundForRun(target)
          : "The assigned specialist is no longer available.",
    };
  const known = profile.skills.length ? await listAgentSkillRecords(prisma, scope) : [];
  const skills: SpecialistForRun["skills"] = [];
  const missingSkills: string[] = [];
  for (const skillName of profile.skills) {
    const skill = findSkillByName(known, skillName);
    if (skill) skills.push({ name: skill.name, content: skill.content });
    else missingSkills.push(skillName);
  }
  return { profile, skills, missingSkills };
}
