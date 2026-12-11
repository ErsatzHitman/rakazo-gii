import type { UiItemScope, UiSurfaceState } from "@rakazo/chat-ui/ui-surface";
import type { UiComponent } from "@rakazo/contracts";
import { uiText } from "@rakazo/contracts";
import type { ColorTokens, ResolvedAppearance } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { createContext, useContext } from "react";

/** What every component of one drawn surface reads: its state, the theme and what is locked. */
export type UiRender = {
  state: UiSurfaceState;
  tokens: ColorTokens;
  scheme: ResolvedAppearance;
  /** Inputs and buttons are off: the surface was sent, or the thread is read-only. */
  locked: boolean;
  /** The action id a send is under way for. */
  sending: string | undefined;
  locale: string;
};

export const UiRenderContext = createContext<UiRender | null>(null);

export function useUiRender(): UiRender {
  const render = useContext(UiRenderContext);
  if (!render) throw new Error("A surface component was drawn outside its card");
  return render;
}

/** Draws the component with this id; layouts call it for their children. */
export type DrawUiChild = (id: string, scope?: UiItemScope) => ReactNode;

/** One component type of the catalog, such as `UiOf<"Text">`. */
export type UiOf<T extends UiComponent["type"]> = Extract<UiComponent, { type: T }>;

/** A prop's text where a component is drawn: its expression evaluated and written in the reader's locale. */
export function useUiText(scope?: UiItemScope) {
  const { state, locale } = useUiRender();
  return (value: unknown) => uiText(state.evaluate(value, scope), locale);
}
