import type { Actor, SpecialistProfile, SpecialistProfileSummary } from "@rakazo/contracts";
import type { PrismaClient, SpecialistProfileRecord, ThreadEvents } from "@rakazo/db";
import {
  getSpecialistProfile,
  listSpecialistProfiles,
  restoreSpecialistProfile,
  retireSpecialistProfile,
  updateSpecialistProfile,
} from "@rakazo/db";

type Events = Pick<ThreadEvents, "publishSpaceChange"> | undefined;

function toSummary(record: SpecialistProfileRecord, actor: Actor): SpecialistProfileSummary {
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    version: record.version,
    skills: record.skills,
    tools: record.toolScope,
    modelProvider: record.modelProvider,
    modelId: record.modelId,
    source: record.source,
    useCount: record.useCount,
    lastUsedAt: record.lastUsedAt?.toISOString() ?? null,
    retiredAt: record.retiredAt?.toISOString() ?? null,
    canEdit: record.userId === actor.userId,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

function toProfile(record: SpecialistProfileRecord, actor: Actor): SpecialistProfile {
  return { ...toSummary(record, actor), instructions: record.instructions };
}

/** Every member of the Space reads its profiles, active first. */
export async function listSpecialistProfileSummaries(
  prisma: PrismaClient,
  actor: Actor,
): Promise<SpecialistProfileSummary[]> {
  const records = await listSpecialistProfiles(prisma, actor.spaceId, { retired: "include" });
  return records.map((record) => toSummary(record, actor));
}

export async function readSpecialistProfileDetail(
  prisma: PrismaClient,
  actor: Actor,
  id: string,
): Promise<SpecialistProfile> {
  return toProfile(await getSpecialistProfile(prisma, actor.spaceId, id), actor);
}

type Change = (record: Promise<SpecialistProfileRecord>) => Promise<SpecialistProfile>;

/** A write the clients re-read after: the signal carries no content. */
function afterWrite(events: Events, actor: Actor): Change {
  return async (written) => {
    const record = await written;
    await events?.publishSpaceChange?.(actor.spaceId, "specialists");
    return toProfile(record, actor);
  };
}

export type SpecialistProfileUpdate = {
  name?: string;
  description?: string;
  instructions?: string;
  skills?: string[];
  tools?: string[] | null;
  modelProvider?: string | null;
  modelId?: string | null;
};

export function updateSpecialistProfileFor(
  prisma: PrismaClient,
  events: Events,
  actor: Actor,
  id: string,
  update: SpecialistProfileUpdate,
): Promise<SpecialistProfile> {
  const { tools, ...rest } = update;
  return afterWrite(
    events,
    actor,
  )(
    updateSpecialistProfile(prisma, actor, id, {
      ...rest,
      ...(tools === undefined ? {} : { toolScope: tools }),
    }),
  );
}

export const retireSpecialistProfileFor = (
  prisma: PrismaClient,
  events: Events,
  actor: Actor,
  id: string,
) => afterWrite(events, actor)(retireSpecialistProfile(prisma, actor, id));

export const restoreSpecialistProfileFor = (
  prisma: PrismaClient,
  events: Events,
  actor: Actor,
  id: string,
) => afterWrite(events, actor)(restoreSpecialistProfile(prisma, actor, id));
