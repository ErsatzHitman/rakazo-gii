---
# Normative token names and roles. Values live in code; this file never copies them.
sources:
  colors: packages/ui-tokens/src/index.ts # webDarkTokens / webLightTokens (web, Electron); mobileDarkTokens / mobileLightTokens (mobile)
  colors-css: packages/ui-tokens/src/tokens.css # generated, do not edit
  tailwind-theme: packages/ui-web/src/styles.css # @theme: type scale, radius, color utilities
  sizes: packages/ui-tokens/src/layout.ts # control and row heights, corner radii (web reads control heights through packages/ui-web/src/lib/control-size.ts)
  mobile-shapes: apps/mobile/lib/appearance/shape.ts # native styles from mobileLayout and touchTarget
  mobile-motion: apps/mobile/lib/appearance/motion.ts
  icons: packages/ui-tokens/src/icons.ts # icon roles: web role, mobile's SF Symbol, Exact's symbol
  components: packages/ui-web/src/components/ui
default-theme: system
surfaces: # web and Electron, bottom to top in dark mode
  - background # page
  - sidebar # app navigation
  - dialog # modal panels
  - card # raised blocks
fills:
  muted: tracks, wells, quiet containers
  accent: hover and pressed fill (ink at low opacity)
  secondary: quiet button fill
  input: control borders and dark-mode selected fills
ink:
  foreground: primary text
  muted-foreground: secondary text
  faint-foreground: tertiary text
  primary: main action and focus
status: [destructive, success, warning]
identity: botColors # assistant identity
type-scale: [caption, label, body-sm, body, body-lg, heading3, heading2, heading1, display]
control-sizes: [xs, sm, default, lg, xl]
radius: [sm, md, lg, xl, 2xl] # all derived from --radius
---

# GII Atlas design

Read this with [AGENTS.md](AGENTS.md) and review the result with [ux-declutter](.agents/skills/ux-declutter/SKILL.md).

## Direction

The Atlas product brief governs interactive surfaces. It specifies screen families, responsive behaviour, keyboard interaction, accessible contrast and recovery for real workflows. The November 2026 owner decisions take precedence within that brief. The corporate brand guide governs the mark, its clear space, single-colour artwork and restrained use of institutional colour. Its print typography, six-colour palette and larger grid serve corporate communications. The application uses the reading scale, semantic colours and 4px rhythm below.

Give the content the first visual priority. Keep one main action and reveal details in place. A control needs a clear purpose, a visible state and a usable next step. Web and Electron share components. Expo uses native navigation, inputs, menus and permissions where possible.

## Colour and surfaces

Edit `atlasColors` in `packages/ui-tokens/src/atlas.ts` and regenerate with `pnpm --filter @rakazo/ui-tokens generate`. Web, Electron and Expo use the same palette. The base values support the alpha client. Read semantic roles through the platform theme instead of setting local colours.

- Light uses a white canvas and dark ink. Dark uses a near-black canvas and light ink. Keep navigation, cards and controls neutral in both themes. Use `background` for the page, `sidebar` for navigation, `dialog` for modal panels, `card` for raised content and `popover` for floating lists. Reserve `muted` for wells, `secondary` for quiet controls and `accent` for interaction highlights.
- Primary actions, links, citations, focus and approval details derive from one blue seed. The web instance theme accepts an optional six-digit `accentSeed` instead of separate colour overrides. Validate both palettes after gamut clipping. Invalid seeds leave the built-in palette in place and produce an operator warning. Keep legacy per-role overrides separate.
- Use `foreground` for text and `mutedForeground` or `faintForeground` for metadata. Aim for at least 4.5:1 for text. Field edges and focus indicators need 3:1 against their surroundings. Labelled buttons can use the softer `controlEdge`. A keyboard focus ring is 2px wide with a 2px offset. Give grouped fields one ring.
- Success is green, stale is amber, and error or destructive intent uses red. Pair colour with a label or symbol. Working and unread states are neutral. Use bot colours for identity, and neutral `chatUser` for outgoing text. Charts and user artwork keep their own data colours.

## Typography

Bundle fonts locally from `packages/ui-tokens/fonts`. Use Hanken Grotesk at 400 for reading, 500 for emphasis, 600 for headings and actions. Reserve Newsreader for page and document titles. UI headings, navigation, chart labels, settings, controls, dialogs and cards stay in Hanken. JetBrains Mono sets code. Use platform fallbacks for unsupported scripts and native system chrome.

| Web role                | Size     | Use                         |
| ----------------------- | -------- | --------------------------- |
| caption, label, body-sm | 14       | Metadata and compact labels |
| body                    | 16       | Reading, forms and actions  |
| body-lg                 | 18       | Strong row titles           |
| heading3                | 22       | Section titles              |
| heading2                | 28       | Dialog titles               |
| heading1                | 32       | Page titles                 |
| display                 | 32 to 44 | Document titles             |

Use `SectionHeading` for section names. Expo uses `typeScale` and respects text scaling up to `MAX_FONT_SCALE`. Keep long names, translated actions and narrow panes usable.

## Spacing and layout

Tailwind's default 4px scale, with no custom spacing tokens. Common rhythm:

- Controls use an 8px gap and 12px inset where space permits.
- Settings rows: `px-4 py-3`. Groups: `space-y-8`.
- Dialog and panel padding: `p-6`, and `sm:px-8` for wide panels.
- Settings content column: `SETTINGS_CONTENT_WIDTH` (`max-w-2xl`, 672px). The settings
  overlay is sized to fit sidebar (200px), padding (64px) and that column.

Forms lay out with `FieldGroup`, `Field` and `FieldLabel` so every form has the same rhythm.
Never hand-space labels.

### One text edge

Text on a page starts on one vertical line, and trailing controls end on one line.

- Inside a bordered group or muted card, rows are padded (`px-4`, or `px-3.5` in the Vault
  list) and their text sets the edge.
- Headings above a group are inset to that edge: `SettingsGroup` titles do this, and a hand-built
  header row uses the same inset (`mx-px px-4` over a bordered group, `px-4` or `px-3.5` over a
  borderless card).
- A `FieldLabel` above its control starts at the control's edge, never inset to its text.
- `Input`, `Textarea` and select triggers share one text inset, so stacked controls line up.
- A header's action button ends on the same line as the controls in the rows below.

## Shape and elevation

Single-line buttons, badges and filter chips use pills. Icon buttons are round. Give text fields and tool cards 12px corners, raised cards and approvals 16px, and the composer 20px. Multi-line controls follow the card shape. Prefer a fine edge to stacked shadows. A floating surface may cast a soft shadow in light mode. In dark mode separate it by fill and edge.

## Motion

Show immediate press feedback. Keep short fades near 150ms. Menus open from their anchor and close quickly. Respect reduced motion by removing travel and continuous decorative effects. Reserve repeating motion for active progress or skeletons. Direct manipulation follows the gesture.

## Iconography

Import web symbols by purpose from `@rakazo/ui-web/icons`. The Hugeicons stroke scales with the glyph to keep its apparent weight consistent. Use a 16px glyph in lists, 20px for primary tools and 14px for compact metadata. Mirror directional navigation in RTL. Native controls use platform symbols. The shared `giiMark` artwork stays flat in one contrasting colour at its original aspect ratio. Pair the 28px mark with GII Atlas in the shell. Keep status colours off the mark.

## Conversation and activity

- Keep the transcript and composer on a common reading edge up to 44rem wide. Touch and narrow windows put message actions below the content. Wide layouts reveal them beside it on hover or focus.
- The inverted composer uses light text on charcoal or dark text on near-white. Attachments go above the text. The field grows from two lines to 12rem before scrolling. Add files sits below the text at the leading edge. Keep available mode controls and the Send or Stop action at the trailing edge. Use 36px controls from 640px and 44px below. Draw the outer focus ring 3px from the field.
- Leave keyboard focus in the field while navigating suggestions. Keep a rejected draft available, associate its error with the text field, and offer an unchanged retry only for that message. A queued mobile send has its own delivery state.
- Activity reflects public progress supplied by the session. Show one active indicator, a concise operation and the available count or time. Expand for individual steps and public results. Distinguish searches, messages, file work and other known actions with icons. Unknown tools keep a readable label. Never expose private reasoning or raw arguments.
- A permission request identifies what will happen and who or what it affects. Keep details expandable, prevent conflicting decisions during submission and replace controls with the outcome. Show a recovery action when a decision fails. Preserve the server's authority over grants and spending.

## States

Check default, hover, keyboard focus, selection, disabled and pending interactions. Preserve a readable prior result during refresh and identify stale reads. Show an empty state only after a successful read. Give failures the next relevant action. Confirm completion once, then return attention to the content. Check all of these in both themes, with reduced motion, touch, text scaling and right-to-left content.

## Components

Web and Electron use shadcn/ui (style `base-nova`) on Base UI, vendored into
`packages/ui-web/src/components/ui` from the official registry only:

```bash
pnpm exec shadcn add <component>
```

Reuse these before writing anything by hand. `pnpm checks` rejects some hand-rolled copies.

### Control sizes

`Button`, `Input`, `InputGroup`, `SelectTrigger` and `OptionSelect` take height from the `size`
prop only (`control-size.ts`), so controls side by side line up:

| Size      | Height | Square    |
| --------- | ------ | --------- |
| `xs`      | 24     | `icon-xs` |
| `sm`      | 32     | `icon-sm` |
| `default` | 40     | `icon`    |
| `lg`      | 44     | `icon-lg` |
| `xl`      | 48     |           |

### Button

| Variant                 | Use                                                                                      |
| ----------------------- | ---------------------------------------------------------------------------------------- |
| `default`               | The one primary action on a screen (primary fill)                                        |
| `secondary`             | Row actions, header actions, Edit, Rename, Change password. The usual choice             |
| `outline`               | Rare: a secondary action that needs an edge on a busy surface                            |
| `ghost`                 | Toolbars and icon-only actions                                                           |
| `text`                  | Inline action that reads as text                                                         |
| `link`                  | Navigation inside copy                                                                   |
| `destructive-secondary` | Remove, delete, leave or disconnect on an ordinary page: neutral, red on hover and press |
| `destructive`           | The confirming button in a destructive confirmation (tinted red)                         |
| `floating`              | Pill over scrolling content (glass)                                                      |

One `default` button per view. Destructive actions go in menus or the bottom of an edit form,
not repeated per row.

**Destructive actions stay neutral until you reach for them.** A page lined with red text reads
as an alarm. On ordinary pages:

- A labelled button uses `destructive-secondary` with an icon that says what happens: `Trash2`
  for remove and delete, `LogOut` for leave, `Unplug` for disconnect. Don't use a trash can for
  actions that delete nothing.
- An icon-only button (a trash can at the end of a row) is `ghost` with `text-muted-foreground`
  and a red hover and press tint.
- Red at rest is for the confirmation step: the `destructive` button in an `AlertDialog`, or a
  danger container that holds the final form (deleting an account).

### Action menus

Use `DropdownMenu` for actions attached to a trigger. A `rounded-xl` popover with a quiet ring
and shadow wraps its contents between 12 and 22 rem, limited by the available space. Long
labels wrap. The panel fades and scales from 95% at its trigger over 150 ms and closes in
100 ms. Reduced motion skips both transitions.

- Give each action a 16px icon or identity mark on the leading edge and a short
  `text-body` label. Reserve the trailing edge for selection checks and submenu arrows.
- Use the shared row spacing, with extra height for touch. Keyboard and pointer highlights
  use `accent`. Checked options also use medium weight.
- Separate groups with an inset rule. Keep destructive actions last, with a `destructive`
  icon and label and a light tint only on highlight.

### Choosing between similar controls

| Need                                                   | Use                             | Not                                  |
| ------------------------------------------------------ | ------------------------------- | ------------------------------------ |
| Pick one of a fixed list                               | `OptionSelect`                  | Native `<select>` (check rejects it) |
| Pick one of 2–4 short options, all visible             | Segmented control               | Radio group                          |
| Switch views of the same content                       | `Tabs`                          | Segmented control                    |
| On or off, applies at once                             | `Switch`                        | Checkbox                             |
| Agree or select in a form                              | `Checkbox`                      | Switch                               |
| Confirm a destructive action                           | `AlertDialog` (`ConfirmDialog`) | `Dialog`                             |
| Transient result                                       | `toast` (sonner)                | Inline banner                        |
| A status or failure that stays until something changes | `Notice`                        | Bare coloured text                   |
| Nothing here yet                                       | `Empty`                         | Custom text block                    |

### Segmented control

`ToggleGroup` with `variant="segmented"` draws the muted track, and its items take the selected
style, including the lighter dark-mode fill. Use `size="sm"` (32px) beside other small controls.
Layout classes (`grid grid-cols-N`, `w-full`) are the only ones you add.

```tsx
<ToggleGroup variant="segmented" spacing={1} className="grid grid-cols-3" value={[value]}>
  <ToggleGroupItem value="a">A</ToggleGroupItem>
```

A standalone `Toggle` in a hand-built track takes `variant="segmented"` too.

### Dialog

`DialogContent` sizes: `default` (`max-w-sm`, confirmations and short forms), `md` 600px,
`lg` 760×680, `xl` 920×680, `2xl` 1080×760. Large sizes use `bg-dialog`, `rounded-2xl` and their
own scroll panes. Every dialog has a `DialogTitle`. Add a `DialogDescription` only when the
title alone doesn't say what happens.

### Notice

`Notice` (`apps/web/src/components/Notice.tsx`) is a tinted message box with `error`, `warning`
and `success` tones. The tone's icon carries the colour, the text stays `foreground`, and errors
render with `role="alert"` and the others with `role="status"`. Put it next to what it is about
(a provider error inside the provider section), not at the top of the page.

```tsx
{
  error ? <Notice tone="error">{error}</Notice> : null;
}
```

### Settings

Settings screens use `SettingsGroup` (titled, bordered list) and `SettingsRow` (label then
control, wrapping when narrow) from `apps/web/src/components/settings/SettingsRows.tsx`, inside
`SETTINGS_CONTENT_WIDTH`.

- Prefer rows (label left, control right) to a stacked form. A setting's longer setup (an API
  key, server fields, sign-in) goes inside its row's children, under the label.
- Selects in a row get a fixed width (`w-56`) so rows line up. Switches sit at the end of the row.
- A list with an add action gets a section header: `SectionHeading` (`heading` variant) on the
  left, a `secondary` button with a `Plus` icon on the right, inset to the text edge. The list
  sits below, in a `SettingsGroup` or a muted card (`rounded-xl bg-muted/50`). Approvals (Rules),
  Vault (Items) and Memory (Memory provider) follow this. When a heading would only repeat the
  page title, pass the button as the group's `action` with no `title`, as Spaces does.
- A record opened from a muted-card list shows its fields in the same card, so it looks the same
  open as in the list.

### Card and Empty

`Card` is a `bg-card` block with `rounded-xl`. `Empty` is the shared empty state. Its `icon`
media variant sits on `bg-muted`.

### Bot identity

Use `botColors` for identity. Use the avatar components in
`packages/ui-web/src` (`bot-avatar`, `group-avatar`, `logo-avatar`, `notification-avatar`).
Keep controls and bubbles on the shared palette.

## Voice and copy

Every visible word is UI.

- Start by asking what can be removed. No explainer text that repeats the interface.
- No em dashes in copy. Use a period, comma or colon (`no-em-dash-copy` check).
- A picker carries a label or sits beside the thing it chooses for. No raw ids on screen.
- A PR that adds user-facing copy quotes it and says why it can't be removed or disclosed later.
- UI strings go through Lingui. Feature PRs never edit `messages.po`.

Proposed, not yet agreed with maintainers (observed in existing copy, not written down):

- Sentence case, short and plain.
- Empty states say what goes here and offer the one action that adds it.
- Errors say what happened and what to do, without blame.

## Mobile

Use Expo Router and native sheets, menus, alerts, pickers and switches. Keep SwiftUI controls,
header items and Liquid Glass on iOS. Draw the thread, composer, cards and avatars with
`StyleSheet`. Read the palette through `useMobileTokens()` or `mobileTokens()`, and use
`lib/native/native.ts` for system colours.

### Surfaces and type

The mobile theme follows the system by default. Read `mobileDarkTokens` and `mobileLightTokens` through the appearance helpers.

Use a single `card` fill per group. Inside a card, lift a panel or field with `glassFill`.
Keep nested tracks and wells visibly darker than that fill with `muted` in both themes.
Reserve native glass for controls over scrolling content. Where it is unavailable, use
`glassFallbackStyle` and its light theme shadow. In dark mode the fill alone lifts the surface.

Use `typeScale` with the shared text components. Give each screen one title. Use `body` for reading and
labels, `cardTitle` for strong row titles, `secondary` for previews and `caption` for metadata.
Underline inline links and composer mentions. Use semibold text for actions inside a settings
group. Keep colour for bot identity, status, native controls and the content itself.

### Layout and controls

Use `shape` from `lib/appearance/shape.ts` for native styles. Its sizes come from
`mobileLayout` and `touchTarget` in `@rakazo/ui-tokens/layout`.

- Measure the pane around the content. Use `useSideInsets` and `useSheetPadding` to respect
  safe edges and the fold. Keep the readable, form and sheet widths in `lib/layout/adaptive-layout.ts`.
- Use the row inset as the page gutter. Give groups more space between them than between
  rows. Align hairlines with the first line of text, including the leading icon column.
- A row or field has a minimum height. Let text wrap and move a long trailing value below
  the label when type grows or the pane narrows. Keep the final control reachable above the keyboard.
- Use smaller corners for tiles, options and fields inside a card. Keep native action capsules
  and circular icon buttons. Even a compact icon needs the full touch target.
- Set assistant prose directly on the canvas. Use `chatUser` for outgoing bubbles and keep
  related cards beside their message. Reserve space for the full measured composer, including
  attachment previews. Keep the primary action in one place as the draft changes.

### Mobile menus

Use `components/menus/menu-view` for anchored actions. Keep native bar menus and context
menus on iOS. Supply an SF Symbol for each action and pair it with an outline icon in
`menu-icon.android`. Use the native checkmark for the current choice.

Anchor to the trailing control by default. Use `align="start"` for a leading trigger such as
Attach. On Android the Compose menu uses the popover surface, card corners and body type.
It grows from 224 to 280 dp with text size, capped by the available pane. Let the system
animate from the trigger, position above the keyboard and dismiss on Back or a tap outside.

Keep related actions together without row borders. Use a single hairline between groups.
Move destructive actions to the end with the destructive color. Use `separateLast` for a
distinct final action. In header menus, mark the final group `secondary` to separate
imports and templates from the primary creation options. Give each tap trigger a single
accessible button with a label and an activation handler.

### Mobile motion

Keep native navigation and gesture transitions. For custom movement use `motion` from
`lib/appearance/motion.ts`. Use `press` for immediate feedback, `quick` for control swaps,
`enter` for new content and `pulse` for skeletons. Bring related content in together with
`riseIn`. Keep cached content still. With Reduce Motion, skip the entrance and the pulse.
Use `PressableScale` for floating controls and `dimOnPress` for plain targets without a
highlight or ripple.

### Feedback

Use `components/ui/screen-state.tsx` for `SkeletonList`, `LoadingState`, `EmptyState` and
`ErrorState`. Match skeletons to the rows they replace. Pass `inline` under existing content.
Offer a single next step when the list is empty and keep retry beside the failed item.
Tests use `screen-state.test-support` because Vitest cannot load Reanimated.

## Checking a UI change

1. Look at it in **both themes**, especially fills on fills.
2. Run the [ux-declutter](.agents/skills/ux-declutter/SKILL.md) pass on a real screenshot.
3. `pnpm lint` and `pnpm checks`.
4. For a PR, embed the CI E2E screenshot (see AGENTS.md).

## Web exceptions

Tinted boxes that stay hand-built on purpose, because `Notice` (a message in a box) doesn't fit:

- The account deletion container holds the final form, not just a message.
- The MCP servers error wraps `ErrorNotice`, which adds a troubleshooting link.
- The computer screen's send error is an edge-to-edge strip across the pane.
- The composer error is an animated strip above the message box, with its own actions.

`destructive` buttons and menu items were all checked: each one confirms an action, sits in a
menu, or ends or declines a call, so none needs the neutral treatment.
