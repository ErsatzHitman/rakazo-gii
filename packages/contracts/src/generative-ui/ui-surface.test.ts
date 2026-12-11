import { describe, expect, it } from "vitest";
import { evaluateUiValue, uiExpressionIssues } from "./ui-expressions.js";
import { readPointer, writePointer } from "./ui-pointer.js";
import {
  applyUiAction,
  checkUiSubmission,
  uiInputErrors,
  uiSubmissionFor,
  uiSubmissionText,
  uiSurfaceHistoryText,
} from "./ui-submission.js";
import { parseUiSurface, patchUiSurface } from "./ui-surface-check.js";
import type { UiSurface } from "./ui-surface-schema.js";

const trip = {
  title: "Trip planner",
  root: "root",
  data: { trip: { city: "lisbon", nights: 3 }, rate: 120 },
  components: [
    { id: "root", type: "Column", children: ["city", "nights", "late", "total", "go"] },
    {
      id: "city",
      type: "Select",
      bind: "/trip/city",
      label: "City",
      required: true,
      options: [
        { value: "lisbon", label: "Lisbon" },
        { value: "porto", label: "Porto" },
      ],
    },
    { id: "nights", type: "NumberField", bind: "/trip/nights", label: "Nights", min: 1, max: 14 },
    { id: "late", type: "Toggle", bind: "/trip/late", label: "Late checkout" },
    {
      id: "total",
      type: "Text",
      text: {
        $format: {
          value: { $mul: [{ $path: "/trip/nights" }, { $path: "/rate" }] },
          as: "currency",
          currency: "EUR",
          digits: 0,
        },
      },
    },
    { id: "go", type: "Button", label: "Book", action: "book" },
  ],
  actions: { book: { type: "submit" } },
};

function surface(input: unknown = trip): UiSurface {
  const parsed = parseUiSurface(input);
  if (parsed.issues) throw new Error(parsed.issues.join("\n"));
  return parsed.surface;
}

describe("parseUiSurface", () => {
  it("accepts a surface whose components, ids and actions all line up", () => {
    expect(surface().components).toHaveLength(6);
  });

  it.each([
    [
      "a missing child",
      { ...trip, components: [{ id: "root", type: "Column", children: ["nope"] }] },
      'root: no component has id "nope"',
    ],
    [
      "a cycle",
      {
        ...trip,
        components: [
          { id: "root", type: "Column", children: ["a"] },
          { id: "a", type: "Card", children: ["root"] },
        ],
      },
      "root: contains itself (root > a > root)",
    ],
    [
      "an unknown expression",
      { ...trip, components: [{ id: "root", type: "Text", text: { $eval: "1" } }] },
      "root/text: unknown expression $eval",
    ],
    [
      "a button with no such action",
      { ...trip, components: [{ id: "root", type: "Button", label: "Go", action: "x" }] },
      'root: no action has id "x"',
    ],
    [
      "a plain http image",
      { ...trip, components: [{ id: "root", type: "Image", url: "http://x.test/a.png", alt: "" }] },
      "root: links and images must be https URLs",
    ],
    [
      "an input repeated by a List",
      {
        ...trip,
        components: [
          { id: "root", type: "List", items: [], template: "row" },
          { id: "row", type: "Toggle", bind: "/done", label: "Done" },
        ],
      },
      "row: an input cannot repeat inside a List; give row buttons args instead",
    ],
  ])("refuses %s with a message the bot can act on", (_case, input, issue) => {
    expect(parseUiSurface(input).issues).toContain(issue);
  });

  it("names the field when a component has an unknown prop", () => {
    const parsed = parseUiSurface({
      ...trip,
      components: [{ id: "root", type: "Text", text: "Hi", color: "red" }],
    });
    expect(parsed.issues?.join("\n")).toContain("color");
  });
});

describe("evaluateUiValue", () => {
  const data = {
    items: [
      { name: "Tea", price: 3, done: true },
      { name: "Cake", price: 5, done: false },
    ],
  };

  it("computes from the data model without running code", () => {
    expect(
      evaluateUiValue(
        {
          $sum: {
            items: { $filter: { items: { $path: "/items" }, where: { $item: "done" } } },
            field: "price",
          },
        },
        { data },
      ),
    ).toBe(3);
    expect(
      evaluateUiValue({ $pluck: { items: { $path: "/items" }, field: "name" } }, { data }),
    ).toEqual(["Tea", "Cake"]);
    expect(
      evaluateUiValue(
        { $if: [{ $gt: [{ $count: { $path: "/items" } }, 1] }, "many", "one"] },
        { data },
      ),
    ).toBe("many");
  });

  it("gives null for a missing path or a division by zero instead of throwing", () => {
    expect(evaluateUiValue({ $path: "/nope/deeper" }, { data })).toBeNull();
    expect(evaluateUiValue({ $div: [1, 0] }, { data })).toBeNull();
  });

  it("reads the List item and the button's args", () => {
    expect(
      evaluateUiValue(
        { $concat: [{ $item: "name" }, " #", { $index: true }] },
        { data, item: data.items[1], index: 1 },
      ),
    ).toBe("Cake #1");
    expect(evaluateUiValue({ $arg: "id" }, { data, args: { id: "a1" } })).toBe("a1");
  });

  it("reports operators that take the wrong arguments", () => {
    expect(uiExpressionIssues({ $eq: [1] }, "x")).toEqual(["x: $eq takes [a, b]"]);
    expect(uiExpressionIssues({ $path: "trip" }, "x")).toEqual([
      "x: $path takes a JSON Pointer starting with /",
    ]);
  });
});

describe("pointers", () => {
  it("writes a copy and never reaches an object's prototype", () => {
    const data = { a: { b: 1 } };
    expect(writePointer(data, "/a/c", 2)).toEqual({ a: { b: 1, c: 2 } });
    expect(data).toEqual({ a: { b: 1 } });
    expect(writePointer({}, "/__proto__/polluted", true)).toEqual({});
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(readPointer({ list: ["x", "y"] }, "/list/1")).toBe("y");
  });
});

describe("actions", () => {
  it("sets, pushes and removes on this device only", () => {
    const scope = { data: { list: ["a"] }, args: { at: 0 } };
    const pushed = applyUiAction(scope.data, { type: "push", path: "/list", value: "b" }, scope);
    expect(pushed).toEqual({ list: ["a", "b"] });
    expect(
      applyUiAction(pushed, { type: "remove", path: "/list", index: { $arg: "at" } }, scope),
    ).toEqual({
      list: ["b"],
    });
  });
});

describe("submissions", () => {
  it("sends each visible input's value and words it as the person's message", () => {
    const ui = surface();
    const submission = uiSubmissionFor(ui, "book", writePointer(ui.data, "/trip/late", true));
    expect(submission).toEqual({
      action: "book",
      values: { "/trip/city": "lisbon", "/trip/nights": 3, "/trip/late": true },
    });
    expect(submission && checkUiSubmission(ui, submission)).toBeUndefined();
    expect(submission && uiSubmissionText(ui, submission)).toBe(
      "Book\nCity: Lisbon\nNights: 3\nLate checkout: Yes",
    );
  });

  it.each([
    ["an action that is not a submit", { action: "nope", values: {} }, "unknown_action"],
    [
      "a value for no input",
      { action: "book", values: { "/trip/city": "porto", "/admin": true } },
      "unknown_value",
    ],
    [
      "an option the surface does not offer",
      { action: "book", values: { "/trip/city": "paris" } },
      "invalid_value",
    ],
    [
      "a number past the input's max",
      { action: "book", values: { "/trip/city": "porto", "/trip/nights": 99 } },
      "invalid_value",
    ],
    [
      "a required input left empty",
      { action: "book", values: { "/trip/city": null } },
      "missing_value",
    ],
  ])("refuses %s on the server", (_case, submission, reason) => {
    expect(checkUiSubmission(surface(), submission)).toBe(reason);
  });

  it("does not hold back sending over a hidden required input", () => {
    const ui = surface({
      ...trip,
      components: [
        { id: "root", type: "Column", children: ["note", "go"] },
        {
          id: "note",
          type: "TextField",
          bind: "/note",
          label: "Note",
          required: true,
          visible: false,
        },
        { id: "go", type: "Button", label: "Book", action: "book" },
      ],
    });
    expect(uiInputErrors(ui, ui.data).size).toBe(0);
  });

  it("tells the bot later what the surface asked and what was sent", () => {
    const ui = surface();
    expect(
      uiSurfaceHistoryText(ui, {
        action: "book",
        values: { "/trip/city": "porto" },
        at: "2026-01-01",
      }),
    ).toBe(
      '[interactive UI "Trip planner"; inputs: City, Nights, Late checkout; actions: Book; sent: Book]',
    );
  });
});

describe("patchUiSurface", () => {
  it("upserts components, drops removed ones and replaces data keys", () => {
    const patched = patchUiSurface(surface(), {
      components: [{ id: "total", type: "Text", text: "Booked" }],
      removeComponents: ["late"],
      data: { rate: null, status: "done" },
    });
    expect(patched.issues).toEqual(['root: no component has id "late"']);
    const fixed = patchUiSurface(surface(), {
      components: [
        { id: "root", type: "Column", children: ["city", "total"] },
        { id: "total", type: "Text", text: "Booked" },
      ],
      removeComponents: ["late", "nights", "go"],
      data: { rate: null },
    });
    expect(fixed.issues).toBeUndefined();
    expect(fixed.surface?.components.map((component) => component.id)).toEqual([
      "root",
      "city",
      "total",
    ]);
    expect(fixed.surface?.data).toEqual({ trip: { city: "lisbon", nights: 3 } });
  });
});
