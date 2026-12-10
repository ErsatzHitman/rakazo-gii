import type { ReactNode } from "react";
import { createElement, Fragment } from "react";

type Action = { label: string; onPress: () => void; disabled?: boolean; busy?: boolean };

const action = ({ label, onPress, disabled, busy }: Action) =>
  createElement("button", { type: "button", onClick: onPress, disabled: disabled || busy }, label);

/** The sheet bar as plain buttons named by their labels, for tests that mock native views. */
export function SheetBar({
  leading,
  title,
  trailing,
}: {
  leading?: ReactNode;
  title?: string;
  trailing?: ReactNode;
}) {
  return createElement(
    Fragment,
    null,
    title ? createElement("h2", null, title) : null,
    leading,
    trailing,
  );
}
export const SheetBarClose = action;
export const SheetBarBack = action;
export const SheetBarConfirm = action;
