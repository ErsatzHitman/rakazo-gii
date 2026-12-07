/** The neutral fake provider peer every adapter emulator and the scripted provider implement. */
export interface LivePeer {
  userSpeaks(itemId: string, text: string): void;
  assistantSpeaks(itemId: string, audio?: Uint8Array): void;
  interrupt(itemId: string): void;
  /** May be sent twice, as a provider may repeat a call. */
  delegate(callId: string, request: string, kind?: "request" | "stop"): void;
  fail(kind: "auth" | "quota" | "rate_limit"): void;
  dropConnection(): void;
  received(): Array<
    | {
        kind: "setup";
        model: string;
        voiceId: string;
        toolNames: string[];
        instructions: string;
        sessionFacts: string;
        store: boolean | undefined;
      }
    | { kind: "ack"; callId: string; status: string }
    | { kind: "silent"; text: string }
    | { kind: "say"; text: string }
    | { kind: "context"; text: string }
    | { kind: "mute"; muted: boolean }
    | { kind: "truncate"; itemId: string; playedMs: number }
    | { kind: "mic"; bytes: number }
    | { kind: "close" }
  >;
}
