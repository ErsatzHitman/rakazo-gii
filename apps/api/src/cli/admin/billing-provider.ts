import type { BillingProvider } from "@rakazo/adapter-kit";
import { StripeBillingProvider } from "@rakazo/adapters";

export function adminBillingProvider(): BillingProvider | undefined {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  return secretKey ? new StripeBillingProvider({ secretKey }) : undefined;
}
