import { useLingui } from "@lingui/react/macro";
import type { SpecialistStatus } from "@rakazo/contracts";

/** The one short word for where a specialist is, shared by the list and the panel. */
export function useSpecialistStatusWord(): (status: SpecialistStatus) => string {
  const { t } = useLingui();
  return (status) => {
    switch (status) {
      case "running":
        return t`Working`;
      case "waiting":
        return t`Needs you`;
      case "failed":
        return t`Failed`;
      case "stopped":
        return t`Stopped`;
      case "completed":
        return t`Done`;
    }
  };
}
