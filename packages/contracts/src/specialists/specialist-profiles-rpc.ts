import { oc } from "@orpc/contract";
import * as z from "zod";
import {
  SpecialistProfileIdInput,
  SpecialistProfileSchema,
  SpecialistProfileSummarySchema,
  UpdateSpecialistProfileInput,
} from "./specialist-profiles.js";

export const specialistProfilesRpc = {
  specialistProfiles: {
    /** Active profiles first, most recently used first, then retired ones. Any member of the Space may read. */
    list: oc.output(z.array(SpecialistProfileSummarySchema)),
    get: oc.input(SpecialistProfileIdInput).output(SpecialistProfileSchema),
    /** Only the member whose Chief made the profile may change it; every change bumps its version. */
    update: oc.input(UpdateSpecialistProfileInput).output(SpecialistProfileSchema),
    retire: oc.input(SpecialistProfileIdInput).output(SpecialistProfileSchema),
    restore: oc.input(SpecialistProfileIdInput).output(SpecialistProfileSchema),
  },
};
