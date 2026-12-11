import type { UiItemScope } from "@rakazo/chat-ui/ui-surface";
import { NativeActionButton } from "../../native/native-action-button";
import type { UiOf } from "./ui-render-context";
import { useUiRender, useUiText } from "./ui-render-context";

const PROMINENCE = {
  primary: "primary",
  secondary: "secondary",
  destructive: "destructive",
  ghost: "quiet",
} as const;

export function UiButton({ component, scope }: { component: UiOf<"Button">; scope?: UiItemScope }) {
  const { state, locked, sending } = useUiRender();
  const text = useUiText(scope);
  const actions = Array.isArray(component.action) ? component.action : [component.action];
  const busy = sending !== undefined && actions.includes(sending);
  return (
    <NativeActionButton
      label={text(component.label)}
      prominence={PROMINENCE[component.variant ?? "primary"]}
      busy={busy}
      disabled={
        locked || sending !== undefined || Boolean(state.evaluate(component.disabled, scope))
      }
      onPress={() => state.run(component, scope)}
    />
  );
}
