import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, createGroupRepos, createRepos, runAsTenant } from "@rakazo/db";

/** Who a fixture belongs to; the rest of an Actor is not read by the repositories. */
export type FixtureOwner = { userId: string; spaceId: string };

const actorFor = ({ userId, spaceId }: FixtureOwner): Actor => ({
  userId,
  spaceId,
  email: `${userId}@example.test`,
  isDeploymentOwner: false,
});

type NewBot = Parameters<ReturnType<typeof createRepos>["createBot"]>[1];

/**
 * An extra bot beside the Space's Chief of Staff, written the way the product once did, so tests
 * of what an old Space still holds do not depend on the API, which now refuses a second
 * assistant. No intro run is queued.
 */
export async function createFixtureBot(
  prisma: PrismaClient,
  owner: FixtureOwner,
  input: Partial<NewBot> & { name: string },
) {
  return runAsTenant(owner, () =>
    createRepos(prisma).createBot(actorFor(owner), {
      description: "",
      instructions: "",
      notifyOnFinish: false,
      ...input,
    }),
  );
}

/** A group chat of existing bots, for tests of old Spaces that still hold one. */
export async function createFixtureGroup(
  prisma: PrismaClient,
  owner: FixtureOwner,
  input: { name: string; botIds: string[] },
) {
  return runAsTenant(owner, () => createGroupRepos(prisma).createGroup(actorFor(owner), input));
}

/** The person who signed up with this email, and the Space they start in. */
export async function fixtureOwner(prisma: PrismaClient, email: string): Promise<FixtureOwner> {
  const system = asSystem(prisma);
  const user = await system.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  return fixtureOwnerOf(prisma, user.id);
}

/** A person by id, in the Space given or else the one they start in. */
export async function fixtureOwnerOf(
  prisma: PrismaClient,
  userId: string,
  spaceId?: string,
): Promise<FixtureOwner> {
  if (spaceId) return { userId, spaceId };
  const member = await asSystem(prisma).spaceMember.findFirstOrThrow({
    where: { userId },
    orderBy: [{ space: { isDefault: "desc" } }, { createdAt: "asc" }],
    select: { spaceId: true },
  });
  return { userId, spaceId: member.spaceId };
}

/** Calls one of the app's procedures as the person the test signed in. */
export type ProcedureCall = (procedure: string, input?: unknown) => Promise<unknown>;

/**
 * The Space's assistant, the Chief of Staff, as a client finds it, then named and briefed as the
 * test needs. Calling it again returns the same bot.
 */
export async function chiefBot(
  call: ProcedureCall,
  profile: {
    name?: string;
    description?: string;
    instructions?: string;
    notifyOnFinish?: boolean;
  } = {},
): Promise<{ id: string }> {
  const { botId } = (await call("onboarding/firstBot", {})) as { botId: string };
  const settings = Object.fromEntries(
    Object.entries(profile).filter(([, value]) => value !== undefined && value !== ""),
  );
  if (Object.keys(settings).length) await call("bots/update", { botId, ...settings });
  return { id: botId };
}

/** Another bot of the person's Space, as an older Space holds one. */
export async function legacyBot(
  prisma: PrismaClient,
  call: ProcedureCall,
  input: Partial<NewBot> & { name: string },
) {
  return createFixtureBot(prisma, (await call("me", {})) as FixtureOwner, input);
}

/** A group chat of the person's bots, as an older Space holds one. */
export async function legacyGroup(
  prisma: PrismaClient,
  call: ProcedureCall,
  input: { name: string; botIds: string[] },
) {
  return createFixtureGroup(prisma, (await call("me", {})) as FixtureOwner, input);
}
