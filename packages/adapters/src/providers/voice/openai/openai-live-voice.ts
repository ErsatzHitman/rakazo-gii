import type {
  AdapterContext,
  AdapterDescriptor,
  LiveOpenRequest,
  LiveSession,
  LiveVoiceCapabilities,
  LiveVoiceProvider,
} from "@rakazo/adapter-kit";
import type { LiveVoiceCatalog } from "@rakazo/contracts";
import type { LiveVoiceDefinition } from "../../../voice/voice-provider-descriptor.js";
import { OpenAiGptLiveProvider } from "./openai-gpt-live.js";
import { OpenAiRealtimeProvider } from "./openai-realtime.js";

/** Voices both families share, in the order Settings lists them. */
const SHARED_VOICES = [
  "marin",
  "cedar",
  "alloy",
  "ash",
  "ballad",
  "coral",
  "echo",
  "sage",
  "shimmer",
  "verse",
];

/** Voices GPT-Live adds (design-wire 2.6), with the language they speak. */
const GPT_LIVE_VOICES: ReadonlyArray<readonly [id: string, language?: string]> = [
  ["pearl"],
  ["quartz"],
  ["ripple"],
  ["halo"],
  ["vesper"],
  ["willow"],
  ["stone"],
  ["gleam"],
  ["meridian"],
  ["beacon"],
  ["delta"],
  ["cinder"],
  ["bossa", "Portuguese"],
  ["tempo", "Portuguese"],
  ["calandria", "Spanish"],
  ["compas", "Spanish"],
  ["hornero", "Spanish"],
  ["luciernaga", "Spanish"],
  ["destello", "Spanish"],
  ["nuri", "German"],
  ["juni", "German"],
  ["flitz", "German"],
  ["brise", "French"],
  ["sillage", "French"],
  ["nira", "Hindi"],
  ["harema", "Japanese"],
  ["shida", "Japanese"],
  ["noeul", "Korean"],
];

function voice(id: string, language?: string) {
  const name = id.charAt(0).toUpperCase() + id.slice(1);
  return { id, label: language ? `${name} (${language})` : name };
}

const DEFAULT_VOICE_ID = "marin";

const REALTIME_VOICES = SHARED_VOICES.map((id) => voice(id));

/** Preference order within a model is the order of `transports`. */
export const OPENAI_LIVE_CATALOG: LiveVoiceCatalog = {
  models: [
    {
      id: "gpt-live-1.1",
      label: "GPT-Live 1.1",
      default: true,
      transports: ["webrtc", "websocket"],
      voices: [...REALTIME_VOICES, ...GPT_LIVE_VOICES.map(([id, language]) => voice(id, language))],
      defaultVoiceId: DEFAULT_VOICE_ID,
      billing: "seconds",
    },
    {
      id: "gpt-realtime-2.1-mini",
      label: "GPT Realtime 2.1 mini",
      transports: ["websocket"],
      voices: REALTIME_VOICES,
      defaultVoiceId: DEFAULT_VOICE_ID,
      billing: "tokens",
    },
    {
      id: "gpt-realtime-2.1",
      label: "GPT Realtime 2.1",
      transports: ["websocket"],
      voices: REALTIME_VOICES,
      defaultVoiceId: DEFAULT_VOICE_ID,
      billing: "tokens",
    },
  ],
};

interface Families {
  gptLive: LiveVoiceProvider;
  realtime: LiveVoiceProvider;
}

/** One provider id for both wire families; the model picks the family. */
export class OpenAiLiveVoiceProvider implements LiveVoiceProvider {
  constructor(private readonly families: Families) {}

  describe(model: string): AdapterDescriptor<LiveVoiceCapabilities> {
    return this.family(model).describe(model);
  }

  open(request: LiveOpenRequest, context: AdapterContext): Promise<LiveSession> {
    return this.family(request.config.model).open(request, context);
  }

  private family(model: string): LiveVoiceProvider {
    return model.startsWith("gpt-live") ? this.families.gptLive : this.families.realtime;
  }
}

export const openaiLive: LiveVoiceDefinition = {
  create: () =>
    new OpenAiLiveVoiceProvider({
      gptLive: new OpenAiGptLiveProvider(),
      realtime: new OpenAiRealtimeProvider(),
    }),
};
