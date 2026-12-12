import { STRATEGIC_INITIATIVE_NONCE_PREFIX } from "@rakazo/db";

export function isStrategicInitiativeRun(input: {
  trigger: string;
  clientNonce?: string | null;
}): boolean {
  if (input.trigger !== "routine") return false;
  const nonce = input.clientNonce?.trim();
  return Boolean(nonce?.startsWith(`${STRATEGIC_INITIATIVE_NONCE_PREFIX}:`));
}
