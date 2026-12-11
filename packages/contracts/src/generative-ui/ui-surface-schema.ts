import * as z from "zod";

/**
 * A bot-composed interface shown inside a chat message: a flat list of components from a fixed
 * catalog, a JSON data model they read and write, and named actions. It is data, never code:
 * every client renders it with its own native controls, and every value a component shows is a
 * literal or an expression from the closed set in `ui-expressions.ts`.
 */
export const UI_SURFACE_LIMITS = {
  components: 200,
  depth: 12,
  children: 50,
  actions: 32,
  options: 100,
  columns: 12,
  tabs: 8,
  series: 4,
  rows: 50,
  /** Items a List or Table draws; the rest are left out rather than slowing the chat. */
  itemsShown: 200,
  expressionDepth: 16,
  text: 4000,
  label: 200,
  title: 120,
  surfaceBytes: 128_000,
  submissionBytes: 16_000,
} as const;

export const UiId = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_.-]+$/, "Use letters, digits, '_', '-' or '.'");

/** An absolute JSON Pointer (RFC 6901) into the surface's data model, such as `/trip/nights`. */
export const UiPointer = z
  .string()
  .max(200)
  .regex(/^(\/[^/]*)+$/, "A JSON Pointer such as /form/name");

/** A literal JSON value or an expression object; `checkUiSurface` checks the expressions. */
const value = z.any();
const optional = z.any().optional();
const flag = z.boolean().optional();
const label = z.string().max(UI_SURFACE_LIMITS.label);
const children = z.array(UiId).max(UI_SURFACE_LIMITS.children);
const gap = z.enum(["none", "sm", "md", "lg"]).optional();
const tone = z.enum(["neutral", "success", "warning", "destructive"]).optional();

export const UiFormatSchema = z.strictObject({
  as: z.enum(["number", "currency", "percent", "date", "datetime"]),
  /** ISO 4217 code for `currency`, such as USD or INR. */
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  digits: z.number().int().min(0).max(6).optional(),
});
export type UiFormat = z.infer<typeof UiFormatSchema>;

const base = { id: UiId, visible: optional };

const layout = [
  z.strictObject({
    ...base,
    type: z.literal("Column"),
    children,
    gap,
    align: z.enum(["start", "center", "end", "stretch"]).optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("Row"),
    children,
    gap,
    align: z.enum(["start", "center", "end"]).optional(),
    justify: z.enum(["start", "center", "end", "between"]).optional(),
    wrap: flag,
  }),
  z.strictObject({ ...base, type: z.literal("Card"), children, title: optional }),
  z.strictObject({
    ...base,
    type: z.literal("Tabs"),
    tabs: z
      .array(z.strictObject({ label: value, child: UiId }))
      .min(1)
      .max(UI_SURFACE_LIMITS.tabs),
  }),
  z.strictObject({
    ...base,
    type: z.literal("List"),
    /** An array; `template` is drawn once per item, where `$item` and `$index` read it. */
    items: value,
    template: UiId,
    empty: optional,
    gap,
  }),
  z.strictObject({ ...base, type: z.literal("Divider") }),
] as const;

const content = [
  z.strictObject({
    ...base,
    type: z.literal("Text"),
    text: value,
    style: z.enum(["title", "heading", "body", "caption", "muted"]).optional(),
  }),
  z.strictObject({ ...base, type: z.literal("Markdown"), text: value }),
  z.strictObject({ ...base, type: z.literal("Badge"), text: value, tone }),
  z.strictObject({
    ...base,
    type: z.literal("Stat"),
    label: value,
    value,
    caption: optional,
    tone,
  }),
  z.strictObject({ ...base, type: z.literal("Progress"), value, max: optional, label: optional }),
  z.strictObject({ ...base, type: z.literal("Image"), url: value, alt: value }),
  z.strictObject({
    ...base,
    type: z.literal("KeyValue"),
    rows: z
      .array(z.strictObject({ label: value, value }))
      .min(1)
      .max(UI_SURFACE_LIMITS.rows),
  }),
  z.strictObject({
    ...base,
    type: z.literal("Table"),
    columns: z
      .array(
        z.strictObject({
          key: z.string().min(1).max(64),
          label,
          align: z.enum(["start", "end"]).optional(),
          format: UiFormatSchema.optional(),
        }),
      )
      .min(1)
      .max(UI_SURFACE_LIMITS.columns),
    /** An array of objects, one per row, read by each column's `key`. */
    rows: value,
  }),
  z.strictObject({
    ...base,
    type: z.literal("Chart"),
    chart: z.enum(["line", "bar"]),
    title: optional,
    unit: optional,
    labels: value,
    series: z
      .array(z.strictObject({ label: value, values: value }))
      .min(1)
      .max(UI_SURFACE_LIMITS.series),
  }),
] as const;

const input = { ...base, bind: UiPointer, label: value };
const inputs = [
  z.strictObject({
    ...input,
    type: z.literal("TextField"),
    placeholder: optional,
    multiline: flag,
    required: flag,
    maxLength: z.number().int().min(1).max(UI_SURFACE_LIMITS.text).optional(),
  }),
  z.strictObject({
    ...input,
    type: z.literal("NumberField"),
    required: flag,
    min: z.number().optional(),
    max: z.number().optional(),
    step: z.number().positive().optional(),
  }),
  z.strictObject({
    ...input,
    type: z.literal("Select"),
    /** `[{ value, label }]`, literal or read from the data model. */
    options: value,
    placeholder: optional,
    required: flag,
  }),
  z.strictObject({
    ...input,
    type: z.literal("Choice"),
    options: value,
    multiple: flag,
    required: flag,
  }),
  z.strictObject({ ...input, type: z.literal("Toggle") }),
  z.strictObject({
    ...input,
    type: z.literal("Slider"),
    min: z.number(),
    max: z.number(),
    step: z.number().positive().optional(),
  }),
] as const;

const actionRef = z.union([UiId, z.array(UiId).min(1).max(8)]);

export const UiComponentSchema = z.discriminatedUnion("type", [
  ...layout,
  ...content,
  ...inputs,
  z.strictObject({
    ...base,
    type: z.literal("Button"),
    label: value,
    /** One action id, or several run in order. */
    action: actionRef,
    variant: z.enum(["primary", "secondary", "destructive", "ghost"]).optional(),
    /** Values the actions read as `$arg`, evaluated where the button is drawn. */
    args: z.record(z.string().max(64), value).optional(),
    disabled: optional,
  }),
]);
export type UiComponent = z.infer<typeof UiComponentSchema>;
export type UiComponentType = UiComponent["type"];
export type UiInputComponent = Extract<UiComponent, { bind: string }>;

export const UI_INPUT_TYPES = [
  "TextField",
  "NumberField",
  "Select",
  "Choice",
  "Toggle",
  "Slider",
] as const satisfies readonly UiInputComponent["type"][];

export function isUiInput(component: UiComponent): component is UiInputComponent {
  return (UI_INPUT_TYPES as readonly string[]).includes(component.type);
}

export const UiActionSchema = z.discriminatedUnion("type", [
  /** Writes a value into the data model on this device; nothing is sent. */
  z.strictObject({ type: z.literal("set"), path: UiPointer, value }),
  /** Appends a value to the array at `path`. */
  z.strictObject({ type: z.literal("push"), path: UiPointer, value }),
  /** Removes the array item at `index` from the array at `path`. */
  z.strictObject({ type: z.literal("remove"), path: UiPointer, index: value }),
  /**
   * Sends the inputs' values (and `context`) to the bot as the person's next message. `once`
   * (the default) leaves the surface read-only after it is sent.
   */
  z.strictObject({
    type: z.literal("submit"),
    label: label.optional(),
    once: flag,
    context: z.record(z.string().max(64), value).optional(),
  }),
  /** Opens an https link after the person taps. */
  z.strictObject({ type: z.literal("open"), url: value }),
]);
export type UiAction = z.infer<typeof UiActionSchema>;

export const UiSurfaceSchema = z.strictObject({
  title: z.string().max(UI_SURFACE_LIMITS.title).optional(),
  root: UiId,
  components: z.array(UiComponentSchema).min(1).max(UI_SURFACE_LIMITS.components),
  data: z.record(z.string(), z.any()).optional(),
  actions: z.record(UiId, UiActionSchema).optional(),
});
export type UiSurface = z.infer<typeof UiSurfaceSchema>;

/** What a person sent from a surface: bound input values by pointer, and the action's context. */
export const UiSubmissionSchema = z.strictObject({
  action: UiId,
  values: z.record(UiPointer, z.any()),
  context: z.record(z.string().max(64), z.any()).optional(),
});
export type UiSubmission = z.infer<typeof UiSubmissionSchema>;

/** A `once` action already sent; the surface shows these values and stays read-only. */
export const UiSubmittedSchema = UiSubmissionSchema.extend({ at: z.string() });
export type UiSubmitted = z.infer<typeof UiSubmittedSchema>;

/** What `show_ui` takes to change a surface it already showed: ids upsert, `null` removes. */
export const UiSurfacePatchSchema = z.strictObject({
  title: z.string().max(UI_SURFACE_LIMITS.title).optional(),
  root: UiId.optional(),
  components: z.array(UiComponentSchema).max(UI_SURFACE_LIMITS.components).optional(),
  removeComponents: z.array(UiId).max(UI_SURFACE_LIMITS.components).optional(),
  /** Top-level data keys to replace; a `null` value removes the key. */
  data: z.record(z.string(), z.any()).optional(),
  actions: z.record(UiId, UiActionSchema.nullable()).optional(),
});
export type UiSurfacePatch = z.infer<typeof UiSurfacePatchSchema>;
