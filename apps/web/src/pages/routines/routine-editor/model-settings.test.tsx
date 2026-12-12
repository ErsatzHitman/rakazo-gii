// @vitest-environment jsdom

import { flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import type { RoutineDraftState } from "../../../lib/routines/routine-draft";
import { emptyRoutineDraftState, emptyWatchDraft } from "../../../lib/routines/routine-draft";
import { RoutineModelSettings } from "./model-settings";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: String.raw }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../../lib/query/rpc", () => {
  const rpc = {
    models: { credentials: async () => [], list: async () => [] },
    specialistProfiles: { list: async () => [{ id: "p1", name: "Researcher", canEdit: true }] },
  };
  return {
    rpc,
    rpcForSpace: () => rpc,
    createSpaceRpc: () => rpc,
    selectedSpaceId: () => null,
    SPACE_SELECTED_EVENT: "space-selected",
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function open(draft: RoutineDraftState, onChange = vi.fn(), computerOffered = false) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createQueryRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <RoutineModelSettings
        draft={draft}
        onChange={onChange}
        fieldId="routine"
        computerOffered={computerOffered}
      />,
    ),
  );
  const trigger = document.querySelector<HTMLButtonElement>('[aria-label="Advanced"]')!;
  await act(async () => trigger.click());
  await act(flush);
  return { root, onChange, trigger };
}

function labeledSwitch(label: string) {
  const field = [...document.querySelectorAll("label")].find((node) => node.textContent === label);
  return field?.control ?? null;
}
const inChatSwitch = () => labeledSwitch("Run in the chat");
const computerSwitch = () => labeledSwitch("Use my computer");

it("uses a neutral model default while the specialist can supply its own model", async () => {
  const { root } = await open({ ...emptyRoutineDraftState(), specialistProfileId: "p1" });
  expect(document.getElementById("routine-model")?.textContent).toBe("Default");
  await act(async () =>
    root.render(
      <RoutineModelSettings
        draft={emptyRoutineDraftState()}
        onChange={vi.fn()}
        fieldId="routine"
      />,
    ),
  );
  expect(document.getElementById("routine-model")?.textContent).toBe("Bot's model");
  await act(async () => root.unmount());
});

it("lets the owner clear an unavailable assignment without allowing chat or computer access", async () => {
  const draft = { ...emptyRoutineDraftState(), specialistProfileId: "retired" };
  const { root, onChange } = await open(draft, vi.fn(), true);
  const picker = document.getElementById("routine-specialist")!;
  expect(picker.textContent).toBe("Unavailable");
  expect(inChatSwitch()).toBeNull();
  expect(computerSwitch()).toBeNull();
  await act(async () => picker.click());
  const clear = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (option) => option.textContent === "None",
  );
  await act(async () => clear!.click());
  expect(onChange).toHaveBeenCalledWith({ ...draft, specialistProfileId: null });
  await act(async () => root.unmount());
});

it("turns on running in the chat from the advanced settings", async () => {
  const draft = emptyRoutineDraftState();
  const { root, onChange } = await open(draft);

  await act(async () => inChatSwitch()!.click());
  expect(onChange).toHaveBeenCalledWith({ ...draft, inChat: true });
  await act(async () => root.unmount());
});

it("marks the advanced button only when the routine runs in the chat", async () => {
  const quiet = await open(emptyRoutineDraftState());
  expect(quiet.trigger.querySelector("span[aria-hidden]")).toBeNull();
  await act(async () => quiet.root.unmount());
  document.body.replaceChildren();
  const { root, trigger } = await open({ ...emptyRoutineDraftState(), inChat: true });

  expect(trigger.querySelector("span[aria-hidden]")).not.toBeNull();
  await act(async () => root.unmount());
});

it("offers no in-chat switch to a routine that watches for changes", async () => {
  const { root } = await open({
    ...emptyRoutineDraftState(),
    inChat: true,
    watch: emptyWatchDraft(),
  });

  expect(inChatSwitch()).toBeNull();
  await act(async () => root.unmount());
});

it("offers Use my computer only where the server offers it, and not with a run in the chat", async () => {
  const hidden = await open(emptyRoutineDraftState());
  expect(computerSwitch()).toBeNull();
  await act(async () => hidden.root.unmount());
  document.body.replaceChildren();

  const draft = emptyRoutineDraftState();
  const { root, onChange } = await open(draft, vi.fn(), true);
  await act(async () => computerSwitch()!.click());
  expect(onChange).toHaveBeenCalledWith({ ...draft, useComputer: true });
  await act(async () => root.unmount());
  document.body.replaceChildren();

  const inChat = await open({ ...draft, inChat: true }, vi.fn(), true);
  expect(computerSwitch()).toBeNull();
  await act(async () => inChat.root.unmount());
  document.body.replaceChildren();

  // The server refuses it once outside events start the routine.
  const hooked = await open({ ...draft, webhookEnabled: true }, vi.fn(), true);
  expect(computerSwitch()).toBeNull();
  await act(async () => hooked.root.unmount());
});

it("turns Use my computer off when the routine starts running in the chat", async () => {
  const draft = { ...emptyRoutineDraftState(), useComputer: true };
  const { root, onChange } = await open(draft, vi.fn(), true);
  await act(async () => inChatSwitch()!.click());
  expect(onChange).toHaveBeenCalledWith({ ...draft, inChat: true, useComputer: false });
  await act(async () => root.unmount());
});
