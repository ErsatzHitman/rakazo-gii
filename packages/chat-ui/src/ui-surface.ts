import type {
  UiComponent,
  UiInputError,
  UiScope,
  UiSubmission,
  UiSubmitted,
  UiSurface,
} from "@rakazo/contracts";
import {
  applyUiAction,
  evaluateUiValue,
  isSafeUiUrl,
  submittedUiData,
  uiComponentsById,
  uiInputErrors,
  uiSubmissionFor,
  writePointer,
} from "@rakazo/contracts";
import { useCallback, useMemo, useState } from "react";

/** What a tap asks the app to do outside the surface. */
export type UiSurfaceIntent =
  | { kind: "submit"; submission: UiSubmission }
  | { kind: "open"; url: string };

export type UiSurfaceBlock = { surface: UiSurface; submitted?: UiSubmitted };

/** Where a component is drawn: inside a List item or not. */
export type UiItemScope = Pick<UiScope, "item" | "index">;

const NO_ERRORS: ReadonlyMap<string, UiInputError> = new Map();

function versionOf(block: UiSurfaceBlock): string {
  return JSON.stringify([block.surface, block.submitted?.at ?? null]);
}

/**
 * The state of one bot-composed surface on this device: the data model its inputs edit, the
 * errors to show once a send was tried, and `run` for a button's actions. Local actions change
 * the data here; a submit or a link becomes an intent the app carries out. When the stored block
 * changes (the bot updated it, or it was sent), the local data starts again from it.
 */
export function useUiSurface(
  block: UiSurfaceBlock,
  onIntent: (intent: UiSurfaceIntent) => void,
  locale?: string,
) {
  const version = versionOf(block);
  const [state, setState] = useState(() => ({
    version,
    data: submittedUiData(block.surface, block.submitted),
    tried: false,
  }));
  if (state.version !== version) {
    setState({ version, data: submittedUiData(block.surface, block.submitted), tried: false });
  }
  const { surface } = block;
  const data = state.version === version ? state.data : submittedUiData(surface, block.submitted);
  const readOnly = Boolean(block.submitted);
  const byId = useMemo(() => uiComponentsById(surface), [surface]);
  const errors = useMemo(
    () => (state.tried ? uiInputErrors(surface, data) : NO_ERRORS),
    [state.tried, surface, data],
  );

  const evaluate = useCallback(
    (value: unknown, scope?: UiItemScope) => evaluateUiValue(value, { data, locale, ...scope }),
    [data, locale],
  );

  const setValue = useCallback(
    (pointer: string, value: unknown) => {
      if (readOnly) return;
      setState((current) => ({ ...current, data: writePointer(current.data, pointer, value) }));
    },
    [readOnly],
  );

  const run = useCallback(
    (button: Extract<UiComponent, { type: "Button" }>, scope?: UiItemScope) => {
      if (readOnly) return;
      const args = button.args
        ? (evaluateUiValue(button.args, { data, locale, ...scope }) as Record<string, unknown>)
        : undefined;
      let next = data;
      const ids = Array.isArray(button.action) ? button.action : [button.action];
      for (const id of ids) {
        const action = surface.actions?.[id];
        if (!action) continue;
        const actionScope = { data: next, locale, args, ...scope };
        if (action.type === "open") {
          const url = evaluateUiValue(action.url, actionScope);
          if (isSafeUiUrl(url)) onIntent({ kind: "open", url });
          continue;
        }
        if (action.type === "submit") {
          const blocked = uiInputErrors(surface, next).size > 0;
          const submission = blocked ? undefined : uiSubmissionFor(surface, id, next, args);
          setState((current) => ({ ...current, data: next, tried: true }));
          if (submission) onIntent({ kind: "submit", submission });
          return;
        }
        next = applyUiAction(next, action, actionScope);
      }
      setState((current) => ({ ...current, data: next }));
    },
    [data, locale, onIntent, readOnly, surface],
  );

  return { surface, data, readOnly, errors, byId, evaluate, setValue, run };
}

export type UiSurfaceState = ReturnType<typeof useUiSurface>;
