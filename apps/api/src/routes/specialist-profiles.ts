import {
  listSpecialistProfileSummaries,
  readSpecialistProfileDetail,
  restoreSpecialistProfileFor,
  retireSpecialistProfileFor,
  updateSpecialistProfileFor,
} from "../specialists/specialist-profiles.js";
import type { RouterContext } from "./context.js";

export function specialistProfilesRoutes(ctx: RouterContext) {
  const { deps, authed } = ctx;
  return {
    specialistProfiles: {
      list: authed.specialistProfiles.list.handler(({ context }) =>
        listSpecialistProfileSummaries(deps.prisma, context.actor),
      ),
      get: authed.specialistProfiles.get.handler(({ context, input }) =>
        readSpecialistProfileDetail(deps.prisma, context.actor, input.id),
      ),
      update: authed.specialistProfiles.update.handler(({ context, input }) => {
        const { id, ...update } = input;
        return updateSpecialistProfileFor(deps.prisma, deps.events, context.actor, id, update);
      }),
      retire: authed.specialistProfiles.retire.handler(({ context, input }) =>
        retireSpecialistProfileFor(deps.prisma, deps.events, context.actor, input.id),
      ),
      restore: authed.specialistProfiles.restore.handler(({ context, input }) =>
        restoreSpecialistProfileFor(deps.prisma, deps.events, context.actor, input.id),
      ),
    },
  };
}
