import type { ConnectorTool } from "@rakazo/adapter-kit";

/** Interactive interfaces a person uses inside the chat. */
export const uiTools: ConnectorTool[] = [
  {
    name: "show_ui",
    description:
      'Show an interactive interface in the chat for the person to use and send back: a form, picker, calculator, table or chart. Call with {"help": true} first for the component guide. Pass a new surface (root and components), or messageId with only the changes to one you showed. Problems come back and nothing is shown.',
    inputSchema: {
      type: "object",
      properties: {
        help: { type: "boolean", description: "Return the component guide instead of showing." },
        messageId: {
          type: "string",
          description: "The messageId a result returned, to change that surface instead of adding.",
        },
        title: { type: "string", description: "Shown above the interface." },
        root: { type: "string", description: "The id of the top component." },
        components: {
          type: "array",
          description: "Components as { id, type, ...props }. With messageId they replace by id.",
          items: { type: "object" },
        },
        removeComponents: {
          type: "array",
          description: "With messageId: ids to remove.",
          items: { type: "string" },
        },
        data: { type: "object", description: "The data model the inputs bind to." },
        actions: { type: "object", description: "Named actions the buttons run." },
      },
    },
  },
];
