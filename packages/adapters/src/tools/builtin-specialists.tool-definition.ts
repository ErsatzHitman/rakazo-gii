import type { ConnectorTool } from "@rakazo/adapter-kit";
import {
  SPECIALIST_DESCRIPTION_MAX,
  SPECIALIST_INSTRUCTIONS_MAX,
  SPECIALIST_NAME_MAX,
  SPECIALIST_SKILLS_MAX,
  SPECIALIST_TOOLS_MAX,
} from "@rakazo/contracts";

export const FIND_SPECIALIST_TOOL = "find_specialist";

/** The Chief's tools that change the library of saved specialists. */
export const SPECIALIST_WRITE_TOOL_NAMES: ReadonlySet<string> = new Set([
  "create_specialist",
  "update_specialist",
  "retire_specialist",
]);

/** Offered to the Chief where it may delegate, never to a specialist. */
export const SPECIALIST_TOOL_NAMES: ReadonlySet<string> = new Set([
  FIND_SPECIALIST_TOOL,
  ...SPECIALIST_WRITE_TOOL_NAMES,
]);

const nameProperty = {
  type: "string",
  maxLength: SPECIALIST_NAME_MAX,
  description: "Short role name, e.g. Researcher. Unique among saved specialists.",
};

const descriptionProperty = {
  type: "string",
  maxLength: SPECIALIST_DESCRIPTION_MAX,
  description: "One line saying when to use this specialist.",
};

const instructionsProperty = {
  type: "string",
  maxLength: SPECIALIST_INSTRUCTIONS_MAX,
  description: "System instructions the specialist works by.",
};

const skillsProperty = {
  type: "array",
  items: { type: "string" },
  maxItems: SPECIALIST_SKILLS_MAX,
  description: "Names of skills it loads on every run.",
};

const toolsProperty = {
  type: "array",
  items: { type: "string" },
  maxItems: SPECIALIST_TOOLS_MAX,
  description:
    "Tool names or areas (files, web, computer, apps, memory, skills ...) it is limited to. It can only get fewer tools than a one-off helper, never more. Omit for the helper's usual tools.",
};

const modelProviderProperty = {
  type: "string",
  description: "Provider id of its model. Set together with model_id.",
};

const modelIdProperty = {
  type: "string",
  description: "Model id or provider/id. Set together with model_provider.",
};

/** Saved specialists the Chief of Staff finds, creates, refines and retires. */
export const specialistTools: ConnectorTool[] = [
  {
    name: FIND_SPECIALIST_TOOL,
    description:
      "Look up saved specialists, reusable helpers with their own instructions, skills and tools. With a query, the best matches; without one, the most recently used. Run one with run_subagent's specialist.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", maxLength: 200, description: "Words describing the work." },
      },
    },
    readOnly: true,
  },
  {
    name: "create_specialist",
    description:
      "Save a specialist for a kind of work that recurs. When a saved one with the same name exists nothing is created. When similar ones exist nothing is created and they are returned, so reuse or update one, or set create_anyway.",
    inputSchema: {
      type: "object",
      properties: {
        name: nameProperty,
        description: descriptionProperty,
        instructions: instructionsProperty,
        skills: skillsProperty,
        tools: toolsProperty,
        model_provider: modelProviderProperty,
        model_id: modelIdProperty,
        create_anyway: {
          type: "boolean",
          description: "Create even though similar specialists exist. A same name still refuses.",
        },
      },
      required: ["name", "description", "instructions"],
    },
  },
  {
    name: "update_specialist",
    description:
      "Refine a saved specialist by name, for instance after its report fell short. Only the fields you pass change, and its version goes up. An empty tools list removes its limit.",
    inputSchema: {
      type: "object",
      properties: {
        name: { ...nameProperty, description: "Current exact name." },
        new_name: { ...nameProperty, description: "A new name." },
        description: descriptionProperty,
        instructions: instructionsProperty,
        skills: skillsProperty,
        tools: toolsProperty,
        model_provider: modelProviderProperty,
        model_id: modelIdProperty,
      },
      required: ["name"],
    },
  },
  {
    name: "retire_specialist",
    description:
      "Retire a saved specialist by name so it is no longer found or run. The user can restore it in Settings.",
    inputSchema: {
      type: "object",
      properties: { name: { ...nameProperty, description: "Exact name." } },
      required: ["name"],
    },
  },
];
