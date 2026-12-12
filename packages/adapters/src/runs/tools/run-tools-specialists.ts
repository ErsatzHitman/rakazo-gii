import { BACKGROUND_HELPER_TRIGGER, ClientError, redactSecrets } from "@rakazo/core";
import type { z } from "zod";
import {
  CreateSpecialistInput,
  createSpecialistFromTool,
  FindSpecialistInput,
  findSpecialistsFromTool,
  RetireSpecialistInput,
  retireSpecialistFromTool,
  specialistToolResult,
  UpdateSpecialistInput,
  updateSpecialistFromTool,
} from "../../specialists/specialist-profile-tools.js";
import { backgroundHelpersAllowed, resolveHelperModelPin } from "../../tasks/background-helpers.js";
import { SUBAGENT_DELEGATION_UNAVAILABLE } from "../../tasks/background-helpers.prompt.js";
import type { RunContext } from "../assembly/run-context.js";
import { argsError } from "../turn/tool-args.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";
import { withoutBlankFields } from "./run-tools-memory.js";

/** Only the Chief can change its roster. */
async function specialistTool<T extends object>(
  ctx: RunContext,
  call: ToolCall,
  schema: z.ZodType<T>,
  work: (input: T) => Promise<object>,
  { writes }: { writes: boolean },
) {
  // A scheduled run may look specialists up but never write one, whatever name its model emits:
  // a saved specialist outlives the run, and the run may have read outside text.
  if (
    !backgroundHelpersAllowed(ctx.run) ||
    (writes && (ctx.run.trigger === "routine" || ctx.run.trigger === BACKGROUND_HELPER_TRIGGER))
  ) {
    return call.finish({ error: SUBAGENT_DELEGATION_UNAVAILABLE });
  }
  const parsed = schema.safeParse(withoutBlankFields(call.args));
  if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
  const result = await specialistToolResult(() => work(parsed.data));
  if (writes && !("error" in result)) {
    await ctx.deps.events.publishSpaceChange?.(ctx.run.spaceId, "specialists");
  }
  return call.finish(result);
}

/** The model a profile names, checked like a helper's own pick: connected, known and not declined. */
async function resolvedModel(
  ctx: RunContext,
  input: { model_provider?: string; model_id?: string },
) {
  if (!input.model_provider || !input.model_id) return null;
  const pin = await resolveHelperModelPin(ctx, input.model_provider, input.model_id);
  if ("error" in pin)
    throw new ClientError("BAD_REQUEST", pin.error, "specialist_model_unavailable");
  return pin;
}

/** Redacts what a saved text must not keep: it outlives the run. */
function redacted<T extends { description?: string; instructions?: string }>(
  ctx: RunContext,
  input: T,
): T {
  return {
    ...input,
    ...(input.description === undefined
      ? {}
      : { description: redactSecrets(input.description, ctx.secrets) }),
    ...(input.instructions === undefined
      ? {}
      : { instructions: redactSecrets(input.instructions, ctx.secrets) }),
  };
}

const scopeOf = (ctx: RunContext) => ({ spaceId: ctx.run.spaceId, userId: ctx.run.userId });

export const specialistTools: ToolHandlers = {
  async find_specialist(ctx, call) {
    return specialistTool(
      ctx,
      call,
      FindSpecialistInput,
      (input) => findSpecialistsFromTool(ctx.deps.prisma, scopeOf(ctx), input),
      { writes: false },
    );
  },
  async create_specialist(ctx, call) {
    return specialistTool(
      ctx,
      call,
      CreateSpecialistInput,
      async (input) =>
        createSpecialistFromTool(
          ctx.deps.prisma,
          scopeOf(ctx),
          redacted(ctx, input),
          await resolvedModel(ctx, input),
        ),
      { writes: true },
    );
  },
  async update_specialist(ctx, call) {
    return specialistTool(
      ctx,
      call,
      UpdateSpecialistInput,
      async (input) =>
        updateSpecialistFromTool(
          ctx.deps.prisma,
          scopeOf(ctx),
          redacted(ctx, input),
          await resolvedModel(ctx, input),
        ),
      { writes: true },
    );
  },
  async retire_specialist(ctx, call) {
    return specialistTool(
      ctx,
      call,
      RetireSpecialistInput,
      (input) => retireSpecialistFromTool(ctx.deps.prisma, scopeOf(ctx), input),
      { writes: true },
    );
  },
};
