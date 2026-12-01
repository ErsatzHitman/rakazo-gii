import { findSkillByName } from "@rakazo/core";
import type { PrismaClient, SpecialistProfileRecord } from "@rakazo/db";
import { findSpecialistProfileByName } from "@rakazo/db";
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

/** The active profile called `name`, with its skills read now, so the run keeps what it started with. */
export async function loadSpecialistForRun(
  prisma: PrismaClient,
  scope: { spaceId: string; userId: string },
  name: string,
): Promise<SpecialistForRun | { error: string }> {
  const profile = await findSpecialistProfileByName(prisma, scope.spaceId, name);
  if (!profile) return { error: specialistNotFoundForRun(name) };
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
