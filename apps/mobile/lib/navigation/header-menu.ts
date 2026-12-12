import type { MenuAction } from "@expo/ui/community/menu";
import type { ScreenHeaderMenuProps } from "./screen-header";

type HeaderItems = ScreenHeaderMenuProps["items"];

/** Keep the same two groups in native iOS bar menus and their in-screen fallbacks. */
export function headerMenuGroups(items: HeaderItems) {
  const split = items.findIndex((item) => item.secondary);
  return split > 0 ? ([items.slice(0, split), items.slice(split)] as const) : ([items] as const);
}

export function headerMenuActions(items: HeaderItems): MenuAction[] {
  const [main, secondary] = headerMenuGroups(items);
  const action = (item: HeaderItems[number]): MenuAction => ({
    id: item.id,
    title: item.label,
    image: item.symbol,
    attributes: { disabled: item.disabled },
  });
  const actions = main.map(action);
  if (secondary) {
    actions.push({
      id: "secondary",
      title: "",
      displayInline: true,
      subactions: secondary.map(action),
    });
  }
  return actions;
}
