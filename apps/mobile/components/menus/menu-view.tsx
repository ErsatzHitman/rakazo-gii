import type { MenuComponentProps, MenuComponentRef } from "@expo/ui/community/menu";
import { MenuView as SystemMenu } from "@expo/ui/community/menu";
import type { Ref } from "react";

export type MenuProps = MenuComponentProps & {
  ref?: Ref<MenuComponentRef>;
  /** Align wide rows to the trailing control, or to the start beside a leading trigger. */
  align?: "start" | "end";
  /** Isolate a final action with a different purpose from the preceding group. */
  separateLast?: boolean;
};

export function MenuView({ align: _align, separateLast, actions, ...props }: MenuProps) {
  const last = actions.at(-1);
  if (!separateLast || !last || actions.length < 2)
    return <SystemMenu actions={actions} {...props} />;
  return (
    <SystemMenu
      {...props}
      actions={[
        ...actions.slice(0, -1),
        { id: "last-section", title: "", displayInline: true, subactions: [last] },
      ]}
    />
  );
}
