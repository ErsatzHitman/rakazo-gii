// @vitest-environment jsdom

import { deferred } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act, createElement, useEffect } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CallDeps, LiveCallHandle, LiveCallHost } from "../../lib/calls/call-session";
import { endCall, startCall } from "../../lib/calls/call-session";
import { CallCard } from "./CallCard";

vi.mock("../../lib/native/haptics", () => ({
  hapticImpact: vi.fn(),
  hapticSelection: vi.fn(),
  hapticSuccess: vi.fn(),
}));

const { activeTags, platform, sessionChange, startBackground, stopBackground, useKeepAwake } =
  vi.hoisted(() => ({
    activeTags: new Set<string>(),
    platform: { OS: "android", Version: 35 },
    sessionChange: {
      generation: 0,
      listeners: new Set<() => void>(),
      /** Emulates a sign-in or sign-out: a new generation notifies every observer. */
      fire() {
        this.generation += 1;
        for (const listener of this.listeners) listener();
      },
    },
    startBackground: vi.fn(async () => false),
    stopBackground: vi.fn(async () => undefined),
    useKeepAwake: vi.fn(),
  }));

vi.mock("../../lib/calls/call-background", () => ({
  startCallBackground: startBackground,
  stopCallBackground: stopBackground,
}));
vi.mock("expo-audio", () => ({
  AudioModule: { getRecordingPermissionsAsync: async () => ({ granted: true }) },
}));
vi.mock("expo-keep-awake", () => ({ useKeepAwake }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
}));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("react-native-reanimated", () => ({ useReducedMotion: () => true }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("react-native", () => {
  function View({ children }: { children?: ReactNode }) {
    return createElement("div", null, children);
  }
  return {
    View,
    Text: ({ children }: { children?: ReactNode }) => createElement("span", null, children),
    Pressable: (props: {
      children?: ReactNode;
      onPress?: () => void;
      accessibilityLabel?: string;
    }) =>
      createElement(
        "button",
        { type: "button", onClick: props.onPress, "aria-label": props.accessibilityLabel },
        props.children,
      ),
    Animated: {
      View,
      Value: class {
        setValue = vi.fn();
      },
      loop: () => ({ start: vi.fn(), stop: vi.fn() }),
      sequence: vi.fn(),
      timing: vi.fn(),
      delay: vi.fn(),
    },
    Platform: platform,
    StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1 },
  };
});
vi.mock("../native/glass-icon-button", () => ({
  GlassIconButton: ({
    accessibilityLabel,
    onPress,
  }: {
    accessibilityLabel: string;
    onPress: () => void;
  }) =>
    createElement("button", { type: "button", "aria-label": accessibilityLabel, onClick: onPress }),
}));
vi.mock("../../lib/api/api", () => ({
  rpc: vi.fn().mockResolvedValue({ name: "Test" }),
  applyMobileThreadEvent: vi.fn(),
  currentApiBase: () => "http://api.test",
  selectedSpaceId: () => "space-1",
  captureApiRequestContext: vi.fn(async () => ({
    apiBase: "http://api.test",
    sessionGeneration: sessionChange.generation,
    headers: {},
  })),
}));
vi.mock("../../lib/api/mobile-types", () => ({
  blockText: vi.fn(),
}));
vi.mock("../../lib/api/api-server", () => ({
  configureSessionEndHangUp: vi.fn(),
}));
vi.mock("../../lib/api/api-live", () => ({
  subscribeThread: vi.fn(),
}));
vi.mock("../../lib/api/session", () => ({
  currentSessionGeneration: () => sessionChange.generation,
  subscribeSessionGeneration: (listener: () => void) => {
    sessionChange.listeners.add(listener);
    return () => sessionChange.listeners.delete(listener);
  },
}));
vi.mock("../../lib/native/native", () => ({ useMobileTokens: () => ({}) }));
vi.mock("../bots/bot-avatar", () => ({ BotAvatar: () => null }));
vi.mock("../native/native-symbol", () => ({ NativeSymbol: () => null }));
vi.mock("./orb/LiveOrb", () => ({
  LiveOrb: ({ state, color }: { state: string; color: string }) =>
    createElement("i", { "data-orb": state, "data-color": color }),
}));
vi.mock("expo-file-system", () => ({ File: class {} }));
const idlePlayback = vi.hoisted(() => ({ status: "idle" }));
vi.mock("../../lib/voice/voice", () => ({
  subscribeVoicePlayback: () => () => undefined,
  getVoicePlaybackState: () => idlePlayback,
  createSpeechOwner: () => Symbol("SpeechOwner"),
  speakText: vi.fn(),
  stopSpeaking: vi.fn(),
  setCallAudio: vi.fn(async () => undefined),
  setDictationAudio: vi.fn(async () => undefined),
}));
vi.mock("../../lib/voice/dictation", () => ({ available: vi.fn(), listen: vi.fn() }));
vi.mock("../../lib/calls/call-sounds", () => ({
  playCallCue: vi.fn(),
  preloadWaitSound: vi.fn(),
  releaseWaitSound: vi.fn(),
  startWaitSound: vi.fn(),
  stopWaitSound: vi.fn(),
}));

const deps: CallDeps = {
  dictate: async () => true,
  record: vi.fn(),
  transcribe: vi.fn(),
  send: vi.fn(),
  answer: vi.fn(),
  followUp: vi.fn(),
  endCall: async () => undefined,
  speak: async () => undefined,
  watch: () => vi.fn(),
  stopSpeaking: vi.fn(),
  audio: async () => undefined,
  cue: async () => undefined,
  waitSound: vi.fn(),
};

function fakeLive() {
  const handle = {
    setMuted: vi.fn(),
    stopWork: vi.fn(),
    thread: vi.fn(),
    hangUp: vi.fn(async () => undefined),
    dispose: vi.fn(async () => undefined),
  } satisfies LiveCallHandle;
  let host: LiveCallHost | undefined;
  return {
    handle,
    live: async (next: LiveCallHost) => {
      host = next;
      return handle;
    },
    host: () => host as LiveCallHost,
  };
}

describe("CallCard live conversation", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    useKeepAwake.mockImplementation((tag: string) => {
      useEffect(() => {
        activeTags.add(tag);
        return () => {
          activeTags.delete(tag);
        };
      }, [tag]);
    });
    platform.OS = "ios";
    sessionChange.generation = 0;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      endCall();
      root.unmount();
    });
    container.remove();
    activeTags.clear();
    vi.unstubAllGlobals();
  });

  const label = (name: string) => container.querySelector(`[aria-label="${name}"]`);

  it("draws the orb in the bot's colour and the line being spoken, instead of the waveform", async () => {
    const live = fakeLive();
    act(() => root.render(<CallCard />));
    await act(async () => {
      startCall({ botId: "bot-1", botName: "Ada", botColor: "", live: live.live }, deps);
    });
    await vi.waitFor(() => expect(container.querySelector("[data-orb]")).not.toBeNull());
    expect(container.querySelector("[data-orb]")?.getAttribute("data-orb")).toBe("connecting");

    await act(async () => {
      live.host().patch({ phase: "speaking", caption: "Here you go", heard: "Hello" });
    });
    expect(container.textContent).toContain("Here you go");
    await act(async () => {
      live.host().patch({ phase: "listening", caption: "Here you go", heard: "Thanks" });
    });
    expect(container.textContent).toContain("Thanks");
    expect(container.textContent).not.toContain("Here you go");
  });

  it("shows Stop in the Settings slot only while the bot's work can be stopped", async () => {
    const live = fakeLive();
    act(() => root.render(<CallCard />));
    await act(async () => {
      startCall({ botId: "bot-1", botName: "Ada", live: live.live }, deps);
    });
    expect(label("Settings")).not.toBeNull();
    expect(label("Stop")).toBeNull();
    const buttons = container.querySelectorAll("button").length;

    await act(async () => {
      live.host().patch({ live: { orb: "working", stoppable: true } });
    });
    expect(label("Stop")).not.toBeNull();
    expect(label("Settings")).toBeNull();
    expect(container.querySelectorAll("button")).toHaveLength(buttons);

    await act(async () => (label("Stop") as HTMLButtonElement).click());
    expect(live.handle.stopWork).toHaveBeenCalledTimes(1);

    await act(async () => {
      live.host().patch({ live: { orb: "listening", stoppable: false } });
    });
    expect(label("Stop")).toBeNull();
    expect(label("Settings")).not.toBeNull();
  });

  it("keeps the waveform and no Stop on a turn-based call", async () => {
    act(() => root.render(<CallCard />));
    await act(async () => {
      startCall({ botId: "bot-1", botName: "Ada" }, deps);
    });
    expect(container.querySelector("[data-orb]")).toBeNull();
    expect(label("Stop")).toBeNull();
    expect(label("Settings")).not.toBeNull();
  });

  it("shows Stop in the Settings slot while a turn-based call speaks, and it cuts the reply", async () => {
    const speech = deferred<undefined>();
    const stopSpeaking = vi.fn(() => speech.resolve(undefined));
    act(() => root.render(<CallCard />));
    await act(async () => {
      startCall(
        { botId: "bot-1", botName: "Ada", greeting: "Hello, Ada here." },
        { ...deps, speak: () => speech.promise, stopSpeaking },
      );
    });
    expect(label("Settings")).toBeNull();
    await act(async () => (label("Stop") as HTMLButtonElement).click());
    expect(stopSpeaking).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(label("Settings")).not.toBeNull());
    expect(label("Stop")).toBeNull();
  });
});
