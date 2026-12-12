import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { OptionSelect } from "./components/ui/option-select.js";
import { Select, SelectTrigger, SelectValue } from "./components/ui/select.js";

it("renders the chevron without adding Base UI's fallback arrow to the trigger text", () => {
  const html = renderToStaticMarkup(
    <Select value="high" items={[{ value: "high", label: "High" }]}>
      <SelectTrigger aria-label="Thinking">
        <SelectValue />
      </SelectTrigger>
    </Select>,
  );

  expect(html).toContain("High");
  expect(html).toContain('data-gii-icon="ChevronDownIcon"');
  expect(html).not.toContain("▼");
});

it("does not show an identifier after its option disappears", () => {
  const html = renderToStaticMarkup(
    <OptionSelect
      value="former-owner-id"
      options={[]}
      aria-label="Owner"
      onValueChange={() => {}}
    />,
  );
  expect(html).toContain("Unavailable");
  expect(html).not.toContain(">former-owner-id<");
});
