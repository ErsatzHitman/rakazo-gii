import { sandboxKindCapabilities, sandboxKindsWhere } from "@rakazo/adapters";
import type { Actor, CloudComputers, ComputerSize } from "@rakazo/contracts";
import { ComputerSizeSchema } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { effectiveComputerSize, isOwnerRole, LIVE_ORGANIZATION } from "@rakazo/db";

async function computerMembership(prisma: PrismaClient, actor: Actor) {
  return prisma.spaceMember.findUnique({
    where: {
      spaceId_userId: { spaceId: actor.spaceId, userId: actor.userId },
      space: { deletingAt: null, organization: LIVE_ORGANIZATION },
    },
    select: { organizationId: true, member: { select: { id: true, role: true } } },
  });
}

export async function listCloudComputers(
  prisma: PrismaClient,
  actor: Actor,
): Promise<CloudComputers | null> {
  const membership = await computerMembership(prisma, actor);
  if (!membership) return null;
  const computers = await prisma.computer.findMany({
    where: {
      spaceId: actor.spaceId,
      kind: { in: sandboxKindsWhere((capabilities) => Boolean(capabilities.sizes?.length)) },
    },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      kind: true,
      scope: true,
      size: true,
      bots: {
        where: { archivedAt: null },
        orderBy: { createdAt: "asc" },
        take: 1,
        select: { name: true },
      },
    },
  });
  const visible = computers.filter(({ scope, bots }) => scope !== "dedicated" || bots.length > 0);
  if (visible.length === 0) return null;
  return {
    available: ComputerSizeSchema.options.filter((size) =>
      visible.every(({ kind }) => sandboxKindCapabilities(kind).sizes?.includes(size)),
    ),
    canManage: isOwnerRole(membership.member.role),
    computers: visible.map(({ id, kind, scope, size, bots }) => ({
      id,
      scope: scope === "dedicated" ? "dedicated" : "team",
      botName: scope === "dedicated" ? (bots[0]?.name ?? null) : null,
      size: effectiveComputerSize(size, sandboxKindCapabilities(kind).sizes ?? []),
      savedSize: ComputerSizeSchema.catch("standard").parse(size),
    })),
  };
}

export async function setCloudComputerSize(
  prisma: PrismaClient,
  actor: Actor,
  computerId: string,
  size: ComputerSize,
): Promise<string> {
  const membership = await computerMembership(prisma, actor);
  if (!membership || !isOwnerRole(membership.member.role))
    throw new ClientError("FORBIDDEN", "Only the organization owner can change computer sizes");
  const { count } = await prisma.computer.updateMany({
    where: {
      id: computerId,
      spaceId: actor.spaceId,
      kind: {
        in: sandboxKindsWhere((capabilities) => capabilities.sizes?.includes(size) === true),
      },
      OR: [{ scope: "team" }, { scope: "dedicated", bots: { some: { archivedAt: null } } }],
      state: { notIn: ["booting", "suspending"] },
      maintenanceId: null,
      space: {
        deletingAt: null,
        memberships: { some: { userId: actor.userId, member: membership.member } },
        organization: LIVE_ORGANIZATION,
      },
    },
    data: { size },
  });
  if (count !== 1) throw new ClientError("CONFLICT", "This computer cannot be resized right now");
  return membership.organizationId;
}
