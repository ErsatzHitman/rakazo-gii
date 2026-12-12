import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ToolActivityDisclosure, ToolSteps } from "./ToolActivityDisclosure";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: unknown }) => children,
  Plural: ({ value, one, other }: { value: number; one: string; other: string }) =>
    (value === 1 ? one : other).replace("#", String(value)),
}));

it("spins only for a running call and leaves an unreported result neutral", () => {
  const html = renderToStaticMarkup(
    <ToolSteps
      steps={[
        { label: "Listed folders", count: 1 },
        { label: "Reading notes", count: 2 },
      ]}
      currentIndex={1}
    />,
  );
  expect(html).toContain("motion-safe:animate-spin");
  expect(html).toContain("Running");
  expect(html).not.toContain("text-success");
  expect(html).toContain("Reading notes ×2");
});

it("summarizes mixed outcomes without marking a failed run successful", () => {
  const html = renderToStaticMarkup(
    <ToolActivityDisclosure
      live={false}
      steps={[
        { label: "Search inbox", count: 3, outcomes: { succeeded: 1, failed: 1, stopped: 1 } },
        { label: "Web search", count: 1, outcomes: { stopped: 1 } },
      ]}
    />,
  );
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).toContain("1 failed 4 tools");
  expect(text).toContain("1 stopped 1 done");
  expect(text).toContain("Web search Stopped");
  expect(html).not.toContain("animate-spin");
});
