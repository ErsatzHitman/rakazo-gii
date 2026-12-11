# Inline generative UI

A bot can compose a small interactive interface inside an ordinary chat message: a trip
planner with a city picker and a live total, a checklist it can update, a comparison table with a
chart, a form whose answers come back to it. It is not limited to a fixed set of cards: the bot
lays out components from a catalog of primitives, gives them a data model, and wires them with
expressions and actions. Every client draws it with its own native controls.

## Why this shape

Rakazo already had three ways to show structured output, and none of them let a bot invent an
interactive interface in the flow of a chat:

| Existing                                                                 | What it does                                                   | Why it is not inline generative UI                                                             |
| ------------------------------------------------------------------------ | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Fixed message blocks (`chart`, `card`, `ask`, `choice`, `tool_question`) | Hand-built cards with one fixed shape each                     | The bot fills slots; it cannot compose a new layout or control                                 |
| Page Kit (`save_page`)                                                   | A JSX document from a component kit, run in a sandboxed iframe | A separate versioned page opened from a card; needs a sandbox per view and a WebView on mobile |
| MCP Apps (`app` block)                                                   | An MCP server's own HTML in a sandboxed frame                  | Written by a tool server, not by the bot; web only in practice                                 |

We compared the published approaches before choosing:

| Approach                   | Model output                                          | Runs code from the model | Native mobile                 | Fit                                             |
| -------------------------- | ----------------------------------------------------- | ------------------------ | ----------------------------- | ----------------------------------------------- |
| A2UI (Google)              | Declarative component list, data model, actions       | No                       | Community renderers           | Shape adopted                                   |
| json-render (Vercel)       | Catalog-constrained JSON with bindings                | No                       | Official React Native package | Bindings and catalog idea adopted               |
| AG-UI (CopilotKit)         | Event protocol for agent and UI state                 | Depends on renderer      | Through the app               | Transport ideas only; Rakazo has its own stream |
| AI SDK generative UI       | Tool parts rendered by app components; RSC `streamUI` | No (RSC is experimental) | Through the app               | Equivalent to our fixed blocks                  |
| MCP Apps / OpenAI Apps SDK | Sandboxed HTML views                                  | Yes, in a sandbox        | WebView only                  | Already supported as the `app` block            |

The declarative path is the only one that renders the same bot output natively on web, desktop
and Android without running model code on the host, and it fits the repository rule that clients
render state while the server owns validation. So a surface is data: the server validates it, the
clients draw it, and an action is a named intent the server checks before anything happens.

## The model

A surface (`packages/contracts/src/generative-ui/`) is:

- `components`: a flat list, each `{ id, type, ...props }`. Layout components name their
  children by id; `root` names the top one. A flat list lets the bot patch one component.
- `data`: a JSON object, the surface's local data model. Inputs bind to it by JSON Pointer.
- `actions`: named actions buttons run.

Catalog:

| Group   | Components                                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------------------ |
| Layout  | `Column`, `Row`, `Card`, `Tabs`, `List` (repeats a template per item), `Divider`                             |
| Content | `Text`, `Markdown`, `Badge`, `Stat`, `Progress`, `Image` (https), `KeyValue`, `Table`, `Chart` (line or bar) |
| Inputs  | `TextField`, `NumberField`, `Select`, `Choice` (single or multiple), `Toggle`, `Slider`                      |
| Actions | `Button`                                                                                                     |

Any prop that shows something may be a literal or an expression, a one-key object from a closed
set: `$path` (data), `$item`/`$index` (List item), `$arg` (button args), logic (`$not`, `$and`,
`$or`, `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$if`, `$default`), arithmetic (`$add`,
`$sub`, `$mul`, `$div`, `$min`, `$max`, `$round`), text (`$concat`, `$format` for number,
currency, percent, date) and collections (`$count`, `$sum`, `$pluck`, `$filter`, `$sort`,
`$join`). Expressions never throw: a missing path or a bad operand gives `null`. Every component
takes `visible`. `Progress.max` defaults to 100; a `Slider` steps by 1, or by a
hundredth of its range when the range is under 10.

Actions:

- `set`, `push`, `remove` change the data model on the device. A calculator, a filter, tabs,
  a checklist or a show-more all work without a round trip.
- `submit` sends the visible inputs' values (and an optional computed `context`) to the bot as
  the person's next message. By default (`once`) the surface then shows what was sent and goes
  read-only.
- `open` opens an https link after a tap.

## Flow

1. The bot calls `show_ui` with a surface. The server parses it with `parseUiSurface`; problems
   go back to the bot as a tool error it can fix (`"root: no component has id \"x\""`). A valid
   surface is published as a `ui` message block.
2. Clients render it with `useUiSurface` from `@rakazo/chat-ui/ui-surface`, which holds the local
   data, evaluates expressions, runs local actions and turns a submit or link into an intent.
   The web renderer uses the shadcn components in `@rakazo/ui-web`; the Android and iOS renderer
   uses the app's native controls.
3. A submit calls `threads.uiAction`. The server locks the thread, re-checks the values against
   the stored surface with `checkUiSubmission` (the client is never trusted), records `submitted`
   on the block for `once` actions, signals the thread, and sends `uiSubmissionText` as the
   person's message replying to the surface. The bot sees it like any reply, steering a running
   turn or starting the next one.
4. The bot can change a surface it showed by calling `show_ui` again with its `messageId` and a
   patch (components upsert by id, data keys replace, `null` removes), for example to show
   results under the form. Updating a sent surface opens it again, with the sent values
   kept in its inputs.

In later turns the bot sees each surface as `uiSurfaceHistoryText`: its title, inputs, actions
and what was sent.

## Limits and safety

- No HTML and no code: unknown props and operators are refused. Markdown goes through the chat's
  markdown renderer; images and links must be https.
- Sizes are capped (`UI_SURFACE_LIMITS`): 200 components, 12 levels, 128,000 characters, 200 list
  items drawn, 16,000 characters per submission.
- Inputs cannot repeat inside a `List`; rows use buttons with `args` instead, so every pointer
  names one value the server can check.
- `show_ui` is offered only in chats a person is in. Routine, webhook and messaging-channel runs
  have no one to tap.
- Streaming partial UI is not supported yet: the agent runtime emits tool calls whole. A surface
  appears once the call is made and updates through later calls.

## Where it lives

| Part                                                         | Code                                                                                              |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Contract: schema, expressions, pointers, checks, submissions | `packages/contracts/src/generative-ui/`                                                           |
| Message block and RPC                                        | `ui` in `threads/message-blocks.ts`, `threads.uiAction` in `threads/threads-rpc.ts`               |
| Shared client state                                          | `useUiSurface` in `packages/chat-ui/src/ui-surface.ts`                                            |
| Tool and its guide                                           | `packages/adapters/src/tools/builtin-ui.tool-definition.ts`, `builtin-ui.prompt.ts`               |
| Tool handler (show and update)                               | `packages/adapters/src/runs/tools/run-tools-ui.ts`                                                |
| Submit on the server                                         | `packages/db/src/threads/ui-actions.ts`, the `uiAction` route in `apps/api/src/routes/threads.ts` |
| Web and desktop renderer                                     | `apps/web/src/components/messages/ui-surface/`                                                    |
| Android and iOS renderer                                     | `apps/mobile/components/cards/ui-surface/`, `components/native/native-slider*.tsx`                |
| Offline demo                                                 | `packages/adapters/src/runtime/scripted-ui-demo.ts`: a message containing "ui demo"               |

A submit is recorded before its message is sent. If the send fails, the route reopens the
surface (`reopenUiAction`) so the person can send it again.
