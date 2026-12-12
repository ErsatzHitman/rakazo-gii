import {
  SpecialistDescription,
  SpecialistInstructions,
  SpecialistName,
  SpecialistSkillNames,
} from "@rakazo/contracts";
import {
  ClientError,
  findSkillByName,
  rankSimilarSpecialists,
  rankSpecialistsForQuery,
} from "@rakazo/core";
import type { PrismaClient, SpecialistProfileRecord } from "@rakazo/db";
import {
  createSpecialistProfile,
  findSpecialistProfileByName,
  listSpecialistProfiles,
  retireSpecialistProfile,
  SpecialistProfileNameTakenError,
  SpecialistProfileNotFoundError,
  updateSpecialistProfile,
} from "@rakazo/db";
import { z } from "zod";
import { listAgentSkillRecords } from "../tools/skill-tools.js";

export const FIND_SPECIALIST_LIMIT = 8;

type Scope = { spaceId: string; userId: string };

/** Stable code of the refusal for a skill name that matches none of the member's skills. */
export const SPECIALIST_SKILL_NOT_FOUND = "specialist_skill_not_found";

class SpecialistSkillNotFoundError extends ClientError {
  constructor(missing: string[]) {
    super(
      "BAD_REQUEST",
      `No skill named ${missing.join(", ")}. Check the names in your skill catalog.`,
      SPECIALIST_SKILL_NOT_FOUND,
    );
    this.name = "SpecialistSkillNotFoundError";
  }
}

const Tools = z.array(z.string().trim().min(1).max(80)).max(64);

const ModelFields = {
  model_provider: z.string().trim().min(1).max(80).optional(),
  model_id: z.string().trim().min(1).max(200).optional(),
};

const modelPairIsWhole = (input: { model_provider?: string; model_id?: string }) =>
  Boolean(input.model_provider) === Boolean(input.model_id);
const MODEL_PAIR = { message: "model_provider and model_id must both be set", path: ["model_id"] };

export const FindSpecialistInput = z.object({ query: z.string().trim().max(200).optional() });

export const CreateSpecialistInput = z
  .object({
    name: SpecialistName,
    description: SpecialistDescription,
    instructions: SpecialistInstructions,
    skills: SpecialistSkillNames.optional(),
    tools: Tools.optional(),
    ...ModelFields,
    create_anyway: z.boolean().optional(),
  })
  .refine(modelPairIsWhole, MODEL_PAIR);

export const UpdateSpecialistInput = z
  .object({
    name: SpecialistName,
    new_name: SpecialistName.optional(),
    description: SpecialistDescription.optional(),
    instructions: SpecialistInstructions.optional(),
    skills: SpecialistSkillNames.optional(),
    tools: Tools.optional(),
    ...ModelFields,
  })
  .refine(modelPairIsWhole, MODEL_PAIR);

export const RetireSpecialistInput = z.object({ name: SpecialistName });

/** What the Chief sees of a saved specialist. The instructions stay out: it reads results, not prompts. */
function specialistSummary(profile: SpecialistProfileRecord) {
  return {
    name: profile.name,
    description: profile.description,
    version: profile.version,
    skills: profile.skills,
    tools: profile.toolScope,
    lastUsedAt: profile.lastUsedAt?.toISOString() ?? null,
  };
}

/** A refusal the Chief can act on, answered as the tool's result. Anything else propagates. */
export async function specialistToolResult<T extends object>(
  work: () => Promise<T>,
): Promise<T | { error: string; code: string }> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ClientError) return { error: error.message, code: error.code };
    throw error;
  }
}

/** Names the member's skills know under their stored spelling, or refuses with the unknown ones. */
async function resolveSkillNames(
  prisma: PrismaClient,
  scope: Scope,
  names: readonly string[],
): Promise<string[]> {
  if (!names.length) return [];
  const known = await listAgentSkillRecords(prisma, scope);
  const found = names.map((name) => ({ name, skill: findSkillByName(known, name) }));
  const missing = found.filter((entry) => !entry.skill).map((entry) => entry.name);
  if (missing.length) throw new SpecialistSkillNotFoundError(missing);
  return [...new Set(found.map((entry) => entry.skill?.name ?? entry.name))];
}

/** An empty list means no limit, so a specialist can go back to the helper's usual tools. */
const toolScopeOf = (tools: string[] | undefined) => (tools?.length ? tools : null);

export async function findSpecialistsFromTool(
  prisma: PrismaClient,
  scope: Scope,
  input: z.infer<typeof FindSpecialistInput>,
) {
  const profiles = await listSpecialistProfiles(prisma, scope.spaceId);
  const found = input.query
    ? rankSpecialistsForQuery(input.query, profiles, FIND_SPECIALIST_LIMIT).map(
        (match) => match.profile,
      )
    : profiles.slice(0, FIND_SPECIALIST_LIMIT);
  return {
    specialists: found.map((profile) => ({
      ...specialistSummary(profile),
      canSchedule: profile.userId === scope.userId,
    })),
  };
}

/**
 * Saves a specialist. The same name as an active one always refuses. Similar ones come back
 * instead of a new profile unless `create_anyway` is set, so the Chief reuses or refines one.
 */
export async function createSpecialistFromTool(
  prisma: PrismaClient,
  scope: Scope,
  input: z.infer<typeof CreateSpecialistInput>,
  model: { provider: string; model: string } | null,
) {
  if (await findSpecialistProfileByName(prisma, scope.spaceId, input.name)) {
    throw new SpecialistProfileNameTakenError(input.name);
  }
  if (!input.create_anyway) {
    const similar = rankSimilarSpecialists(
      input,
      await listSpecialistProfiles(prisma, scope.spaceId),
    );
    if (similar.length) {
      return {
        created: false as const,
        note: "Nothing was created. Reuse or update one of these, or call again with create_anyway if this is a different kind of work.",
        similar: similar.map(({ profile }) => ({
          name: profile.name,
          description: profile.description,
          version: profile.version,
        })),
      };
    }
  }
  const skills = await resolveSkillNames(prisma, scope, input.skills ?? []);
  const created = await createSpecialistProfile(prisma, scope, {
    name: input.name,
    description: input.description,
    instructions: input.instructions,
    skills,
    toolScope: toolScopeOf(input.tools),
    modelProvider: model?.provider ?? null,
    modelId: model?.model ?? null,
  });
  return { created: true as const, specialist: specialistSummary(created) };
}

export async function updateSpecialistFromTool(
  prisma: PrismaClient,
  scope: Scope,
  input: z.infer<typeof UpdateSpecialistInput>,
  model: { provider: string; model: string } | null,
) {
  const profile = await findSpecialistProfileByName(prisma, scope.spaceId, input.name);
  if (!profile) throw new SpecialistProfileNotFoundError();
  const skills = input.skills ? await resolveSkillNames(prisma, scope, input.skills) : undefined;
  const updated = await updateSpecialistProfile(prisma, scope, profile.id, {
    ...(input.new_name === undefined ? {} : { name: input.new_name }),
    ...(input.description === undefined ? {} : { description: input.description }),
    ...(input.instructions === undefined ? {} : { instructions: input.instructions }),
    ...(skills === undefined ? {} : { skills }),
    ...(input.tools === undefined ? {} : { toolScope: toolScopeOf(input.tools) }),
    ...(model ? { modelProvider: model.provider, modelId: model.model } : {}),
  });
  return {
    updated: updated.version !== profile.version,
    specialist: specialistSummary(updated),
  };
}

export async function retireSpecialistFromTool(
  prisma: PrismaClient,
  scope: Scope,
  input: z.infer<typeof RetireSpecialistInput>,
) {
  const profile = await findSpecialistProfileByName(prisma, scope.spaceId, input.name);
  if (!profile) throw new SpecialistProfileNotFoundError();
  await retireSpecialistProfile(prisma, scope, profile.id);
  return { retired: true as const, name: profile.name };
}
