# Migrating a billed deployment to GII Atlas

Atlas uses organization membership, Space permissions and configured model connections for internal work. Employees do not purchase a plan, redeem a code or complete a payment step to open the workspace.

If this installation previously billed customers, check existing subscriptions with the payment provider before switching the deployment. Removing checkout from the application does not cancel an external subscription or refund an invoice. Keep historical billing records for reconciliation. Handle cancellations and refunds through the authorized billing operator.

For an existing Stripe deployment, supply `STRIPE_SECRET_KEY` to the admin CLI in the operator environment. Preview the [cancellation or refund](./self-host.md#account-deletion-and-legacy-billing-records) before confirming it.

See [account and organization setup](./self-host-accounts.md) to onboard employees and [model setup](./self-host-models.md) to configure their access to models.
