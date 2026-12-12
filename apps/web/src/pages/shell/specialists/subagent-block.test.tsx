// @vitest-environment jsdom
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { SpecialistPanelProvider } from "./specialist-panel-context";
import { SubagentBlock } from "./subagent-block";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (parts: TemplateStringsArray) => parts[0] }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@rakazo/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children: string }) => <p>{children}</p>,
}));

const block = {
  kind: "subagent" as const,
  agentId: "agent-block",
  name: "writer",
  task: "A long brief",
  status: "completed" as const,
  result: "A long report",
};

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
afterEach(() => {
  root.unmount();
  container.remove();
});

function mount(panel: Parameters<typeof SpecialistPanelProvider>[0]["value"], messageId: string) {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  flushSync(() =>
    root.render(
      <SpecialistPanelProvider value={panel}>
        <SubagentBlock block={block} messageId={messageId} />
      </SpecialistPanelProvider>,
    ),
  );
}
const open = () =>
  [...container.querySelectorAll("button")].find((button) => button.textContent === "Open");

it("opens the specialist whose card this message is", () => {
  const openRun = vi.fn();
  mount(
    { runIdForCard: (id) => (id === "message-1" ? "run-1" : undefined), open: openRun },
    "message-1",
  );
  flushSync(() => open()?.click());
  expect(openRun).toHaveBeenCalledWith("run-1");
});

it("offers no Open for a card that is not a known specialist's", () => {
  mount({ runIdForCard: () => undefined, open: vi.fn() }, "live-card");
  expect(open()).toBeUndefined();
});

it("offers no Open outside a shell that has a panel", () => {
  mount(null, "message-1");
  expect(open()).toBeUndefined();
});
