/** What show_ui returns for {"help": true}: the catalog a surface is composed from. */
export const UI_TOOL_GUIDE = `# show_ui: an interface inside the chat

A surface is a flat list of components from the catalog below, a data model they read and write, and named actions. It is data, never code or HTML. Pass { title?, root, components, data?, actions? }; the person sees it in the chat message and uses it with native controls.

## Rules
- components is flat: each is { id, type, ...props } with a unique id of letters, digits, _ - . Layout components name their children by id; root is the id of the top one.
- Any prop that shows a value takes a literal or an expression. Every component takes visible (a literal or expression; false hides it).
- An input binds a JSON Pointer into data with bind, such as "/trip/nights", and shows what data holds there. Put its starting value in data.
- An input cannot sit inside a List template. A List row that needs a tap uses a Button with args and reads them with $arg.
- Links and images are https only. Use Markdown for formatted text; never HTML.
- A button runs the actions named by its action (one id, or an array run in order). Define each in actions.
- Keep it small: only the controls the task needs, with short labels.

## Components
Layout:
- Column { children, gap?: none|sm|md|lg, align?: start|center|end|stretch }
- Row { children, gap?, align?: start|center|end, justify?: start|center|end|between, wrap? }
- Card { children, title? }
- Tabs { tabs: [{ label, child }] } (up to 8)
- List { items, template, empty?, gap? }: draws the template component once per item; inside it $item and $index read the item
- Divider
Content:
- Text { text, style?: title|heading|body|caption|muted }
- Markdown { text }
- Badge { text, tone?: neutral|success|warning|destructive }
- Stat { label, value, caption?, tone? }
- Progress { value, max? (default 100), label? }
- Image { url, alt }
- KeyValue { rows: [{ label, value }] }
- Table { columns: [{ key, label, align?: start|end, format?: { as, currency?, digits? } }], rows: [objects read by each column's key] }
- Chart { chart: line|bar, title?, unit?, labels: [..], series: [{ label, values: [..] }] } (up to 4 series)
Inputs (each has bind and label):
- TextField { placeholder?, multiline?, required?, maxLength? }
- NumberField { min?, max?, step?, required? }
- Select { options: [{ value, label }], placeholder?, required? }
- Choice { options, multiple?, required? }: tappable options, one or several
- Toggle
- Slider { min, max, step? (default 1, or a hundredth of a range under 10) }
Actions:
- Button { label, action, variant?: primary|secondary|destructive|ghost, args?: { name: value }, disabled? }

## Expressions
A one-key object. Data: { "$path": "/a/b" }, { "$item": "field" }, { "$index": true }, { "$arg": "name" }.
Logic: $not, $and, $or (arrays), $eq $ne $gt $gte $lt $lte ([a, b]), $if ([cond, then, else]), $default ([value, fallback]).
Math: $add $sub $mul $div $min $max ([..]), $round ([value, places]).
Text: $concat ([..]); $format { value, as: number|currency|percent|date|datetime, currency?: "EUR", digits? }.
Lists: $count (value), $sum { items, field }, $pluck { items, field }, $filter { items, where }, $sort { items, by, desc? }, $join { items, separator? }.
A missing path or bad operand gives null and never fails.

## Actions
Named in actions, run by a Button:
- { type: "set", path, value }: write a value into data on the device
- { type: "push", path, value }: append to the array at path
- { type: "remove", path, index }: remove an array item
- { type: "submit", label?, once?, context? }: send the visible inputs' values (and context, an object of expressions) to you as the person's next message, then answer it. By default (once) the surface then shows what was sent and goes read-only.
- { type: "open", url }: open an https link after a tap

## Changing a surface
show_ui returns a messageId. Call show_ui again with messageId and only the changes: components (upserted by id), removeComponents, root, title, data (top-level keys replace, null removes), actions (null removes). Use it to show results under a form or to confirm a submission; a sent surface becomes interactive again with the sent values kept. Keep the messageId from a result; a later turn lists it beside the surface. Prefer one surface you update over many new ones.

## Example
{ "title": "Plan", "root": "r", "data": { "n": 2 }, "components": [
  { "id": "r", "type": "Column", "children": ["n", "t", "go"] },
  { "id": "n", "type": "NumberField", "bind": "/n", "label": "Nights", "min": 1, "max": 14 },
  { "id": "t", "type": "Text", "text": { "$concat": ["Total ", { "$format": { "value": { "$mul": [{ "$path": "/n" }, 90] }, "as": "currency", "currency": "EUR" } }] } },
  { "id": "go", "type": "Button", "label": "Book", "action": "book" } ],
  "actions": { "book": { "type": "submit" } } }`;
