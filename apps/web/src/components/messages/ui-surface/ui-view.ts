import type { UiItemScope, UiSurfaceState } from "@rakazo/chat-ui/ui-surface";
import { uiText } from "@rakazo/contracts";
import { createContext, useContext } from "react";

/** What every component of one surface needs: its state, the reader's locale and what is held. */
export type UiView = {
  state: UiSurfaceState;
  locale: string;
  /** Inputs and buttons are held: the surface was sent, or a send is in flight. */
  locked: boolean;
  /** The submit action in flight, so its button can show that it is working. */
  sendingAction: string | undefined;
};

export const UiViewContext = createContext<UiView | null>(null);

export function useUiView(): UiView {
  const view = useContext(UiViewContext);
  if (!view) throw new Error("A surface component is drawn outside its surface");
  return view;
}

/** A prop that shows text, as the reader sees it. */
export function useUiText(): (value: unknown, scope?: UiItemScope) => string {
  const { state, locale } = useUiView();
  return (value, scope) => uiText(state.evaluate(value, scope), locale);
}
