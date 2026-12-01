import type { SpecialistProfileSource } from "@rakazo/contracts";
import { SPECIALIST_PROFILE_ERROR_CODES } from "@rakazo/contracts";
import { ClientError, normalizeSpecialistName, specialistNameKey } from "@rakazo/core";
import { z } from "zod";
import type {
  PrismaClient,
  SpecialistProfile as SpecialistProfileRow,
} from "../database/client.js";
import { Prisma } from "../database/client.js";
import {
  JsonColumnMismatchError,
  readJsonColumn,
  reportJsonColumnOnce,
} from "../database/json-column.js";
import { isUniqueViolation } from "../database/prisma-errors.js";

type Client = Pick<PrismaClient, "specialistProfile"> | Prisma.TransactionClient;

export class SpecialistProfileNotFoundError extends ClientError {
  constructor() {
    super("NOT_FOUND", "That specialist does not exist.", SPECIALIST_PROFILE_ERROR_CODES.notFound);
    this.name = "SpecialistProfileNotFoundError";
  }
}

export class SpecialistProfileNameTakenError extends ClientError {
  constructor(name: string) {
    super(
      "CONFLICT",
      `A specialist named ${name} already exists. Use it or choose another name.`,
      SPECIALIST_PROFILE_ERROR_CODES.nameTaken,
    );
    this.name = "SpecialistProfileNameTakenError";
  }
}

export class SpecialistProfileNotCreatorError extends ClientError {
  constructor() {
    super(
      "FORBIDDEN",
      "Only the member whose Chief of Staff made this specialist can change it.",
      SPECIALIST_PROFILE_ERROR_CODES.notCreator,
    );
    this.name = "SpecialistProfileNotCreatorError";
  }
}

export class SpecialistProfileChangedError extends ClientError {
  constructor() {
    super(
      "CONFLICT",
      "This specialist changed while you were editing it. Reload and try again.",
      SPECIALIST_PROFILE_ERROR_CODES.changed,
    );
    this.name = "SpecialistProfileChangedError";
  }
}

export type SpecialistProfileRecord = {
  id: string;
  spaceId: string;
  /** The member whose Chief made it. */
  userId: string;
  name: string;
  description: string;
  instructions: string;
  skills: string[];
  /** Tool names or areas it is limited to; null for the helper's normal tools. */
  toolScope: string[] | null;
  modelProvider: string | null;
  modelId: string | null;
  version: number;
  source: SpecialistProfileSource;
  useCount: number;
  lastUsedAt: Date | null;
  retiredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type SpecialistProfileActor = { spaceId: string; userId: string };

export type SpecialistProfileFields = {
  name: string;
  description: string;
  instructions: string;
  skills: string[];
  toolScope: string[] | null;
  modelProvider: string | null;
  modelId: string | null;
};

const SkillNames = z.array(z.string());
const ToolScope = z.array(z.string()).nullable();
const Source = z.enum(["chief", "user"]);

/**
 * Reads a stored profile. A skill list that does not match is shown empty, since a missing skill
 * only fails to load. A tool scope that does not match is rejected, because a fallback of "no
 * scope" would give the specialist every tool.
 */
export function readSpecialistProfile(row: SpecialistProfileRow): SpecialistProfileRecord {
  const at = (column: string) => ({ table: "specialist_profiles", column, id: row.id });
  return {
    id: row.id,
    spaceId: row.spaceId,
    userId: row.userId,
    name: row.name,
    description: row.description,
    instructions: row.instructions,
    skills: readJsonColumn(SkillNames, row.skills, at("skills"), { fallback: [] }),
    toolScope: readJsonColumn(ToolScope, row.toolScope, at("toolScope"), "reject"),
    modelProvider: row.modelProvider,
    modelId: row.modelId,
    version: row.version,
    source: Source.catch("chief").parse(row.source),
    useCount: row.useCount,
    lastUsedAt: row.lastUsedAt,
    retiredAt: row.retiredAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

const toolScopeColumn = (scope: string[] | null) => (scope === null ? Prisma.DbNull : scope);

async function findRow(db: Client, spaceId: string, id: string): Promise<SpecialistProfileRow> {
  const row = await db.specialistProfile.findFirst({ where: { id, spaceId } });
  if (!row) throw new SpecialistProfileNotFoundError();
  return row;
}

function requireCreator(row: SpecialistProfileRow, actor: SpecialistProfileActor): void {
  if (row.userId !== actor.userId) throw new SpecialistProfileNotCreatorError();
}

/** Turns the unique index's refusal into the domain error, and leaves any other failure alone. */
function nameTakenOr(error: unknown, name: string): unknown {
  return isUniqueViolation(error) ? new SpecialistProfileNameTakenError(name) : error;
}

export type NewSpecialistProfile = Pick<
  SpecialistProfileFields,
  "name" | "description" | "instructions"
> &
  Partial<Pick<SpecialistProfileFields, "skills" | "toolScope" | "modelProvider" | "modelId">>;

/** Makes a profile at version 1. An active profile of the same name, ignoring case, refuses it. */
export async function createSpecialistProfile(
  db: Client,
  owner: SpecialistProfileActor,
  input: NewSpecialistProfile,
  source: SpecialistProfileSource = "chief",
): Promise<SpecialistProfileRecord> {
  const name = normalizeSpecialistName(input.name);
  try {
    const row = await db.specialistProfile.create({
      data: {
        spaceId: owner.spaceId,
        userId: owner.userId,
        name,
        description: input.description,
        instructions: input.instructions,
        skills: input.skills ?? [],
        toolScope: toolScopeColumn(input.toolScope ?? null),
        modelProvider: input.modelProvider ?? null,
        modelId: input.modelId ?? null,
        source,
      },
    });
    return readSpecialistProfile(row);
  } catch (error) {
    throw nameTakenOr(error, name);
  }
}

export type ListSpecialistProfilesOptions = {
  /** Whether retired profiles come back with the active ones, alone, or not at all (the default). */
  retired?: "include" | "only" | "exclude";
  limit?: number;
};

/**
 * Active profiles first, the most recently used first, then retired ones, the most recently
 * retired first. A profile whose stored tool scope is unreadable is left out and reported, so one
 * bad row does not hide the rest.
 */
export async function listSpecialistProfiles(
  db: Client,
  spaceId: string,
  options: ListSpecialistProfilesOptions = {},
): Promise<SpecialistProfileRecord[]> {
  const retired = options.retired ?? "exclude";
  const rows = await db.specialistProfile.findMany({
    where: {
      spaceId,
      ...(retired === "exclude"
        ? { retiredAt: null }
        : retired === "only"
          ? { retiredAt: { not: null } }
          : {}),
    },
    orderBy: [
      { retiredAt: { sort: "desc", nulls: "first" } },
      { lastUsedAt: { sort: "desc", nulls: "last" } },
      { createdAt: "desc" },
      { id: "asc" },
    ],
    ...(options.limit === undefined ? {} : { take: options.limit }),
  });
  const records: SpecialistProfileRecord[] = [];
  for (const row of rows) {
    try {
      records.push(readSpecialistProfile(row));
    } catch (error) {
      if (!(error instanceof JsonColumnMismatchError)) throw error;
      reportJsonColumnOnce(
        "Specialist profile left out because its tool scope is unreadable",
        error.row,
      );
    }
  }
  return records;
}

/**
 * The active profile with this name, ignoring case and extra spaces, or null. Compared here rather
 * than in the query, because a database pattern match would read `%` and `_` in a name as wildcards.
 */
export async function findSpecialistProfileByName(
  db: Client,
  spaceId: string,
  name: string,
): Promise<SpecialistProfileRecord | null> {
  const key = specialistNameKey(name);
  const rows = await db.specialistProfile.findMany({ where: { spaceId, retiredAt: null } });
  const row = rows.find((candidate) => specialistNameKey(candidate.name) === key);
  return row ? readSpecialistProfile(row) : null;
}

export async function getSpecialistProfile(
  db: Client,
  spaceId: string,
  id: string,
): Promise<SpecialistProfileRecord> {
  return readSpecialistProfile(await findRow(db, spaceId, id));
}

export type SpecialistProfilePatch = Partial<SpecialistProfileFields>;

const sameList = (a: readonly string[] | null, b: readonly string[] | null) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Changes a profile and bumps its version once. Only the member whose Chief made it may. Values
 * that match what is stored change nothing, and a patch that changes nothing leaves the version
 * alone. A change made since the profile was read refuses with `SpecialistProfileChangedError`.
 */
export async function updateSpecialistProfile(
  db: Client,
  actor: SpecialistProfileActor,
  id: string,
  patch: SpecialistProfilePatch,
): Promise<SpecialistProfileRecord> {
  const row = await findRow(db, actor.spaceId, id);
  requireCreator(row, actor);
  const current = readSpecialistProfile(row);
  const name = patch.name === undefined ? undefined : normalizeSpecialistName(patch.name);
  const data: Prisma.SpecialistProfileUpdateManyMutationInput = {};
  if (name !== undefined && name !== current.name) data.name = name;
  if (patch.description !== undefined && patch.description !== current.description) {
    data.description = patch.description;
  }
  if (patch.instructions !== undefined && patch.instructions !== current.instructions) {
    data.instructions = patch.instructions;
  }
  if (patch.skills !== undefined && !sameList(patch.skills, current.skills)) {
    data.skills = patch.skills;
  }
  if (patch.toolScope !== undefined && !sameList(patch.toolScope, current.toolScope)) {
    data.toolScope = toolScopeColumn(patch.toolScope);
  }
  if (patch.modelProvider !== undefined && patch.modelProvider !== current.modelProvider) {
    data.modelProvider = patch.modelProvider;
  }
  if (patch.modelId !== undefined && patch.modelId !== current.modelId) {
    data.modelId = patch.modelId;
  }
  if (Object.keys(data).length === 0) return current;
  try {
    const { count } = await db.specialistProfile.updateMany({
      where: { id, spaceId: actor.spaceId, version: row.version },
      data: { ...data, version: { increment: 1 } },
    });
    if (count === 0) throw new SpecialistProfileChangedError();
  } catch (error) {
    throw nameTakenOr(error, name ?? current.name);
  }
  return getSpecialistProfile(db, actor.spaceId, id);
}

/** Takes a profile out of use and frees its name. Retiring a retired profile changes nothing. */
export async function retireSpecialistProfile(
  db: Client,
  actor: SpecialistProfileActor,
  id: string,
): Promise<SpecialistProfileRecord> {
  const row = await findRow(db, actor.spaceId, id);
  requireCreator(row, actor);
  if (row.retiredAt) return readSpecialistProfile(row);
  await db.specialistProfile.updateMany({
    where: { id, spaceId: actor.spaceId, retiredAt: null },
    data: { retiredAt: new Date() },
  });
  return getSpecialistProfile(db, actor.spaceId, id);
}

/** Brings a retired profile back. It refuses when an active profile took its name meanwhile. */
export async function restoreSpecialistProfile(
  db: Client,
  actor: SpecialistProfileActor,
  id: string,
): Promise<SpecialistProfileRecord> {
  const row = await findRow(db, actor.spaceId, id);
  requireCreator(row, actor);
  if (!row.retiredAt) return readSpecialistProfile(row);
  try {
    await db.specialistProfile.updateMany({
      where: { id, spaceId: actor.spaceId, retiredAt: { not: null } },
      data: { retiredAt: null },
    });
  } catch (error) {
    throw nameTakenOr(error, row.name);
  }
  return getSpecialistProfile(db, actor.spaceId, id);
}

/**
 * Counts one use of the version a run starts with. False when the profile was changed or retired
 * since the caller read it, in which case nothing is counted and the run should not start. Any
 * member's run may call it.
 */
export async function recordSpecialistProfileUse(
  db: Client,
  profile: { spaceId: string; id: string; version: number },
  now: Date = new Date(),
): Promise<boolean> {
  const { count } = await db.specialistProfile.updateMany({
    where: { id: profile.id, spaceId: profile.spaceId, version: profile.version, retiredAt: null },
    data: { useCount: { increment: 1 }, lastUsedAt: now },
  });
  return count === 1;
}
