import { Trans } from "@lingui/react/macro";
import { AdminLayout } from "../auth/AdminPage";
import { PluginSubmissionsPanel } from "./PluginSubmissionsPanel";

export function AdminPluginsPage() {
  return (
    <AdminLayout title={<Trans>Plugin submissions</Trans>} backTo="/admin">
      <PluginSubmissionsPanel />
    </AdminLayout>
  );
}
