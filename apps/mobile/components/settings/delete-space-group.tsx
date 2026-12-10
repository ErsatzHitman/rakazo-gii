import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Alert } from "react-native";
import { errorText } from "../../lib/api/user-error";
import { queryClient, refreshRpcQueries, rpcQuery, useSave } from "../../lib/query/query";
import type { SettingsTarget } from "../../lib/query/settings-target";
import { canDeleteSpace, deleteSpaceTitle, removeSpace } from "../../lib/spaces/remove-space";
import { RowIcon } from "../ui/row-accessories";
import { SettingsGroup, SettingsRow } from "./settings-group";

/** Deleting a Space, for the people who may: everyone in it loses it. */
export function DeleteSpaceGroup({ spaceId, target }: { spaceId: string; target: SettingsTarget }) {
  const { t } = useLingui();
  const router = useRouter();
  const space = useQuery(rpcQuery("spaces/list"), queryClient).data?.spaces.find(
    (entry) => entry.id === spaceId,
  );
  const remove = useSave({
    target,
    save: (id: string, send) => removeSpace(id, send),
    onSaved: async () => {
      await refreshRpcQueries("spaces/list");
      router.back();
    },
    onFailed: (failure) =>
      Alert.alert(t`Could not delete space`, errorText(failure, t`Try again.`)),
    closesScreen: true,
  });
  if (!space || !canDeleteSpace(space)) return null;
  return (
    <SettingsGroup>
      <SettingsRow
        accessibilityRole="button"
        destructive
        leading={<RowIcon destructive ios="trash" android="trash-outline" />}
        title={t`Delete space`}
        disabled={remove.pending}
        onPress={() =>
          Alert.alert(deleteSpaceTitle(space), t`This removes the space for everyone.`, [
            { text: t`Cancel`, style: "cancel" },
            { text: t`Delete`, style: "destructive", onPress: () => remove.run(space.id) },
          ])
        }
      />
    </SettingsGroup>
  );
}
