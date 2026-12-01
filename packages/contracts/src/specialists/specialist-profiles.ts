import * as z from "zod";
import { Id, IsoDate } from "../ids.js";

export const SPECIALIST_NAME_MAX = 80;
export const SPECIALIST_DESCRIPTION_MAX = 300;
export const SPECIALIST_INSTRUCTIONS_MAX = 20_000;
export const SPECIALIST_SKILLS_MAX = 20;
export const SPECIALIST_TOOLS_MAX = 64;

const oneLine = (value: string) => !/[\r\n]/.test(value);

export const SpecialistName = z
  .string()
  .trim()
  .min(1)
  .max(SPECIALIST_NAME_MAX)
  .refine(oneLine, "A name is one line");
/** One line saying when to use the specialist. */
export const SpecialistDescription = z
  .string()
  .trim()
  .min(1)
  .max(SPECIALIST_DESCRIPTION_MAX)
  .refine(oneLine, "A description is one line");
export const SpecialistInstructions = z.string().trim().min(1).max(SPECIALIST_INSTRUCTIONS_MAX);
/** Names of the skills it loads. */
export const SpecialistSkillNames = z
  .array(z.string().trim().min(1).max(80))
  .max(SPECIALIST_SKILLS_MAX);
/** Tool names or tool areas it may use. A list can only narrow the helper's tools, and `null` means they are unchanged. */
export const SpecialistToolScope = z
  .array(z.string().trim().min(1).max(80))
  .min(1)
  .max(SPECIALIST_TOOLS_MAX)
  .nullable();

export const SpecialistProfileSourceSchema = z.enum(["chief", "user"]);
export type SpecialistProfileSource = z.infer<typeof SpecialistProfileSourceSchema>;

/** A profile without its instructions, for lists and for the Chief's search. */
export const SpecialistProfileSummarySchema = z.object({
  id: Id,
  name: z.string(),
  description: z.string(),
  /** Bumps on every update. */
  version: z.number().int(),
  skills: z.array(z.string()),
  /** Tool names or areas it is limited to; null for the helper's normal tools. */
  tools: z.array(z.string()).nullable(),
  modelProvider: z.string().nullable(),
  modelId: z.string().nullable(),
  source: SpecialistProfileSourceSchema,
  useCount: z.number().int(),
  lastUsedAt: IsoDate.nullable(),
  /** Set while it is retired. */
  retiredAt: IsoDate.nullable(),
  /** Whether the viewer may edit, retire or restore it: only the member whose Chief made it. */
  canEdit: z.boolean(),
  createdAt: IsoDate,
  updatedAt: IsoDate,
});
export type SpecialistProfileSummary = z.infer<typeof SpecialistProfileSummarySchema>;

export const SpecialistProfileSchema = SpecialistProfileSummarySchema.extend({
  instructions: z.string(),
});
export type SpecialistProfile = z.infer<typeof SpecialistProfileSchema>;

/** A model is set or cleared as a pair. */
function modelPairIsWhole(value: {
  modelProvider?: string | null;
  modelId?: string | null;
}): boolean {
  const provider = value.modelProvider;
  const model = value.modelId;
  if (provider === undefined && model === undefined) return true;
  if (provider === undefined || model === undefined) return false;
  return (provider === null) === (model === null);
}

export const UpdateSpecialistProfileInput = z
  .object({
    id: Id,
    name: SpecialistName.optional(),
    description: SpecialistDescription.optional(),
    instructions: SpecialistInstructions.optional(),
    skills: SpecialistSkillNames.optional(),
    tools: SpecialistToolScope.optional(),
    modelProvider: z.string().trim().min(1).max(80).nullable().optional(),
    modelId: z.string().trim().min(1).max(200).nullable().optional(),
  })
  .refine(modelPairIsWhole, {
    message: "Set or clear modelProvider and modelId together",
    path: ["modelId"],
  });
export type UpdateSpecialistProfileInput = z.infer<typeof UpdateSpecialistProfileInput>;

export const SpecialistProfileIdInput = z.object({ id: Id });

/** Stable codes of the refusals clients may switch on. */
export const SPECIALIST_PROFILE_ERROR_CODES = {
  notFound: "specialist_profile_not_found",
  nameTaken: "specialist_profile_name_taken",
  notCreator: "specialist_profile_not_creator",
  changed: "specialist_profile_changed",
} as const;
export type SpecialistProfileErrorCode =
  (typeof SPECIALIST_PROFILE_ERROR_CODES)[keyof typeof SPECIALIST_PROFILE_ERROR_CODES];
