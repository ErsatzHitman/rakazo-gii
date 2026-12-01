import { createContext, useContext } from "react";

/**
 * Lets a chat card open its specialist's panel without the shell passing it through the
 * transcript. `runIdForCard` is the specialist whose card has this message id, when it has one.
 */
export type SpecialistPanel = {
  runIdForCard: (cardMessageId: string) => string | undefined;
  open: (runId: string) => void;
};

const SpecialistPanelContext = createContext<SpecialistPanel | null>(null);

export const SpecialistPanelProvider = SpecialistPanelContext.Provider;

export function useSpecialistPanel(): SpecialistPanel | null {
  return useContext(SpecialistPanelContext);
}
