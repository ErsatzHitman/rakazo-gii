import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SuccessPop } from "./primitives";

describe("SuccessPop", () => {
  it("announces its label politely from the root status region", () => {
    const html = renderToString(<SuccessPop label="Saved" />);
    const rootTag = html.slice(0, html.indexOf(">") + 1);

    expect(rootTag).toContain('role="status"');
    expect(html).toContain("Saved");
  });

  it("draws the check and fades in its label only with motion enabled", () => {
    const html = renderToString(<SuccessPop label="Saved" />);
    expect(html).toContain("motion-safe:animate-[bui-check_200ms_ease-out_both]");
    expect(html).toContain("motion-safe:fade-in-0");
  });

  it("leaves no inline animation that ignores reduced motion", () => {
    const html = renderToString(<SuccessPop label="Done" />);

    expect(html).not.toContain("style=");
    expect(html).toContain("Done");
  });
});
