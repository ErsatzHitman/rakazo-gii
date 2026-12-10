import type { BillingProvider } from "@rakazo/adapter-kit";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  billingAccountForOrganization,
  ownedBillingAccounts,
  personalOrganizationIds,
  releaseByokTrialCheckouts,
  syncBillingSnapshot,
  syncCreditPurchases,
} from "@rakazo/db";
import { withCheckoutLease } from "../../billing/checkout-lease.js";

export function legacyBillingMaintenance(prisma: PrismaClient, provider: BillingProvider) {
  async function sync(customerId: string) {
    const account = await prisma.billingAccount.findUnique({ where: { customerId } });
    if (!account) return;
    const listPurchases = provider.listCreditPurchases?.bind(provider);
    if (listPurchases)
      await syncCreditPurchases(prisma, account.organizationId, () => listPurchases(customerId));
    await syncBillingSnapshot(prisma, customerId, () =>
      provider.getCustomerSubscription(customerId),
    );
  }

  async function cancelOrganizationSubscriptions(
    organizationId: string,
    expectedCustomerId: string,
  ) {
    await withCheckoutLease(prisma, organizationId, async (underLease) => {
      const account = await billingAccountForOrganization(prisma, organizationId);
      if (account?.customerId !== expectedCustomerId)
        throw new ClientError(
          "CONFLICT",
          "The billing account changed. Preview the cancellation again.",
        );
      await provider.cancelCustomerSubscriptions(account.customerId);
      await sync(account.customerId);
      await underLease((tx) => releaseByokTrialCheckouts(tx, organizationId));
    });
  }

  return {
    sync,
    cancelOrganizationSubscriptions,
    async cancelForDeletedUser(userId: string) {
      const departing = new Set(await personalOrganizationIds(prisma, userId));
      for (const account of await ownedBillingAccounts(prisma, userId))
        if (departing.has(account.organizationId))
          await cancelOrganizationSubscriptions(account.organizationId, account.customerId);
    },
  };
}
