// @vitest-environment jsdom

import type { SpecialistProfile } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";

const specialistProfiles = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  retire: vi.fn(),
  restore: vi.fn(),
}));
vi.mock("../../lib/query/rpc", () => {
  const rpc = { specialistProfiles };
  return {
    rpc,
    rpcForSpace: () => rpc,
    createSpaceRpc: () => rpc,
    selectedSpaceId: () => null,
    SPACE_SELECTED_EVENT: "space-selected",
  };
});
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    String.raw({ raw: parts }, ...values);
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});
vi.mock("@rakazo/ui-web", () => ({
  Button: ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => <button {...props} />,
  Input: (props: ComponentProps<"input">) => <input {...props} />,
  Textarea: (props: ComponentProps<"textarea">) => <textarea {...props} />,
  Spinner: () => <span data-testid="spinner" />,
  SectionHeading: ({ children }: { children?: ReactNode }) => <h3>{children}</h3>,
  Field: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FieldGroup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  FieldLabel: ({ htmlFor, children }: { htmlFor: string; children: ReactNode }) => (
    <label htmlFor={htmlFor}>{children}</label>
  ),
}));

import { spaceChanged } from "../../lib/query/space-changes";
import { SpecialistProfilesSettings } from "./SpecialistProfilesSettings";

function profile(fields: Partial<SpecialistProfile> = {}): SpecialistProfile {
  return {
    id: "p1",
    name: "Market researcher",
    description: "Finds and compares public sources",
    instructions: "Cite every source.",
    version: 2,
    skills: [],
    tools: null,
    modelProvider: null,
    modelId: null,
    source: "chief",
    useCount: 0,
    lastUsedAt: null,
    retiredAt: null,
    canEdit: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...fields,
  };
}

let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createQueryRoot(host);
  for (const procedure of Object.values(specialistProfiles)) procedure.mockReset();
  specialistProfiles.list.mockResolvedValue([profile()]);
  specialistProfiles.get.mockResolvedValue(profile());
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => void (await flush()));
const show = async () => {
  await act(async () => root.render(<SpecialistProfilesSettings />));
  await settle();
};
const rows = () => [
  ...host.querySelectorAll<HTMLButtonElement>('[data-testid="specialist-profile-row"]'),
];
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((node) => node.textContent === label);
const open = async () => {
  await show();
  await act(async () => rows()[0]!.click());
  await settle();
};
function typeInto(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}
const field = (label: string) =>
  host.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `#${[...host.querySelectorAll("label")].find((node) => node.textContent === label)!.htmlFor.replace(/:/g, "\\:")}`,
  )!;

it("lists active specialists, and retired ones only under their own heading", async () => {
  specialistProfiles.list.mockResolvedValue([
    profile(),
    profile({
      id: "p2",
      name: "Editor",
      description: "Tightens drafts",
      retiredAt: "2026-12-02T00:00:00.000Z",
    }),
  ]);
  await show();
  expect(rows().map((row) => row.textContent)).toEqual([
    "Market researcherFinds and compares public sources",
    "EditorTightens drafts",
  ]);
  expect(host.querySelector('[data-testid="specialist-profiles-retired"]')?.textContent).toContain(
    "Retired",
  );
  expect(host.querySelector('[data-testid="specialist-profiles-retired"]')?.textContent).toContain(
    "Editor",
  );
  expect(host.textContent?.match(/Retired/g)).toHaveLength(1);
});

it("says so when there are no specialists", async () => {
  specialistProfiles.list.mockResolvedValue([]);
  await show();
  expect(host.textContent).toBe("No specialists yet");
});

it("sends only the edited fields and keeps the draft when the name is taken", async () => {
  specialistProfiles.update.mockRejectedValue(
    Object.assign(new Error("taken"), { code: "specialist_profile_name_taken" }),
  );
  await open();
  expect(button("Save")!.disabled).toBe(true);
  await act(async () => typeInto(field("Instructions"), "Cite every source. Be brief."));
  await act(async () => typeInto(field("Name"), "Editor"));
  await act(async () => button("Save")!.click());
  await settle();
  expect(specialistProfiles.update).toHaveBeenCalledWith({
    id: "p1",
    name: "Editor",
    instructions: "Cite every source. Be brief.",
  });
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("That name is taken");
  expect(field("Name").value).toBe("Editor");
});

it("retires an active specialist and restores a retired one", async () => {
  specialistProfiles.retire.mockResolvedValue(profile({ retiredAt: "2026-12-02T00:00:00.000Z" }));
  specialistProfiles.restore.mockResolvedValue(profile());
  await open();
  await act(async () => button("Retire")!.click());
  await settle();
  expect(specialistProfiles.retire).toHaveBeenCalledWith({ id: "p1" });
  specialistProfiles.get.mockResolvedValue(profile({ retiredAt: "2026-12-02T00:00:00.000Z" }));
  await act(async () => {
    await spaceChanged("specialists", root.queryClient);
  });
  await settle();
  await act(async () => button("Restore")!.click());
  await settle();
  expect(specialistProfiles.restore).toHaveBeenCalledWith({ id: "p1" });
});

it("offers no edits to a member who did not make the specialist", async () => {
  specialistProfiles.get.mockResolvedValue(profile({ canEdit: false }));
  await open();
  expect(button("Save")).toBeUndefined();
  expect(button("Retire")).toBeUndefined();
  expect(field("Instructions").readOnly).toBe(true);
});

it("reads the list again when the server signals a change", async () => {
  await show();
  expect(specialistProfiles.list).toHaveBeenCalledTimes(1);
  specialistProfiles.list.mockResolvedValue([profile(), profile({ id: "p2", name: "Editor" })]);
  await act(async () => {
    await spaceChanged("specialists", root.queryClient);
  });
  await settle();
  expect(specialistProfiles.list).toHaveBeenCalledTimes(2);
  expect(rows()).toHaveLength(2);
});
