import { useLingui } from "@lingui/react/macro";
import { useNow, useTimeout } from "@rakazo/chat-ui/hooks";
import { Button, cn } from "@rakazo/ui-web";
import { ArrowUp, Check, ChevronUp, Lock, Mic, Trash2 } from "lucide-react";
import type { PointerEvent, RefObject } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { IconTooltip } from "../../../components/IconTooltip";
import { dictation } from "../../../lib/calls/dictation";
import { hasOpenDialog } from "../../../lib/platform/has-open-dialog";
import { useEventListener } from "../../../lib/use-event-listener";
import { isApplePlatform, isEditableTarget, primaryModifier } from "../shell-shortcuts";

/** How far the finger travels up before the recording locks hands-free. */
export const LOCK_DISTANCE_PX = 64;
/** A press shorter than this is a tap, which dictates into the draft instead of sending. */
export const TAP_MS = 350;
/** The bubble now carries only errors, so it stays long enough to read. */
const NOTICE_MS = 6_000;

/** What the words become: text for the draft to review, or a message sent as it is. */
export type DictationIntent = "draft" | "send";

type Recording = { locked: boolean; startedAt: number; intent: DictationIntent } | null;

/**
 * Dictation beside the text box. A tap, a key press or Cmd/Ctrl+D starts hands-free
 * dictation that ends with the words in the draft. Where `sendOnRelease` holds, pressing
 * longer than a tap records while held and sends on release; sliding up while holding locks
 * the recording, to send or discard by hand.
 */
export function useHoldToTalk({
  transcribe,
  disabled,
  sendOnRelease,
  onText,
}: {
  transcribe?: boolean;
  disabled?: boolean;
  sendOnRelease: boolean;
  onText: (text: string, intent: DictationIntent) => void;
}) {
  const { t } = useLingui();
  const [recording, setRecording] = useState<Recording>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [lift, setLift] = useState(0);
  // A new object shows the notice for another NOTICE_MS.
  const [notice, setNotice] = useState<{ text: string } | null>(null);
  useTimeout(() => setNotice(null), notice ? NOTICE_MS : null, notice);
  // When the pointer went down, and whether it has now stayed down past a tap.
  const [pressedAt, setPressedAt] = useState<number | null>(null);
  const [holding, setHolding] = useState(false);
  useTimeout(() => setHolding(true), pressedAt === null ? null : TAP_MS, pressedAt);
  const recordingRef = useRef(recording);
  /** The running recording's intent, which a tap changes after its words callback was set up. */
  const session = useRef<{ intent: DictationIntent } | null>(null);
  const onTextRef = useRef(onText);
  useEffect(() => {
    onTextRef.current = onText;
  }, [onText]);
  /** Dictation reported listening for this recording, so a later idle means it ended. */
  const started = useRef(false);
  const gesture = useRef<{ startY: number; startedAt: number } | null>(null);

  const showNotice = useCallback((text: string) => setNotice({ text }), []);

  useEffect(
    () =>
      dictation.subscribe((snapshot) => {
        if (!recordingRef.current) return;
        if (snapshot.status === "listening") started.current = true;
        setTranscript(snapshot.transcript);
        setTranscribing(snapshot.status === "transcribing");
        if (snapshot.status !== "idle" || !started.current) return;
        started.current = false;
        recordingRef.current = null;
        setRecording(null);
        setTranscribing(false);
        setLift(0);
        setPressedAt(null);
        setHolding(false);
        if (snapshot.error) showNotice(snapshot.error);
      }),
    [showNotice],
  );

  useEffect(
    () => () => {
      // Words already on their way to the server were meant to be kept, so only a recording
      // still listening is cancelled; `onText` decides where late words go.
      if (recordingRef.current && dictation.state.status !== "transcribing")
        dictation.stop("cancel");
    },
    [],
  );

  const start = useCallback(
    (locked: boolean, intent: DictationIntent) => {
      started.current = false;
      setNotice(null);
      setTranscript("");
      const next = { locked, startedAt: Date.now(), intent };
      const own = { intent };
      session.current = own;
      recordingRef.current = next;
      setRecording(next);
      void dictation.listen({
        mode: "hold",
        transcribe,
        onFinal: (text) => onTextRef.current(text, own.intent),
      });
    },
    [transcribe],
  );

  const submit = useCallback(() => {
    if (!recordingRef.current) return;
    dictation.submitHold();
  }, []);

  const cancel = useCallback(() => {
    gesture.current = null;
    started.current = false;
    recordingRef.current = null;
    setRecording(null);
    setTranscribing(false);
    setLift(0);
    setPressedAt(null);
    setHolding(false);
    dictation.stop("cancel");
  }, []);

  /** Locks the running recording, so it goes on without the pointer; a tap turns it into a draft. */
  const lock = useCallback((intent?: DictationIntent) => {
    gesture.current = null;
    setLift(0);
    setPressedAt(null);
    setHolding(false);
    const current = recordingRef.current;
    if (!current) return;
    const next = { ...current, locked: true, intent: intent ?? current.intent };
    if (session.current) session.current.intent = next.intent;
    recordingRef.current = next;
    setRecording(next);
  }, []);

  const startDictation = useCallback(() => {
    if (disabled || recordingRef.current) return;
    start(true, "draft");
  }, [disabled, start]);

  const status = recording ? (transcribing ? t`Transcribing…` : t`Listening…`) : "";
  // A held pointer outlives a change of the draft that turned release-to-send off.
  const pointerLive = sendOnRelease || (recording !== null && !recording.locked);

  return {
    recording,
    transcribing,
    transcript,
    lift,
    sendOnRelease,
    holding,
    status,
    notice: notice?.text ?? null,
    submit,
    cancel,
    startDictation,
    buttonProps: {
      ...(pointerLive && {
        onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
          if (disabled || event.button !== 0 || recordingRef.current) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture?.(event.pointerId);
          const now = Date.now();
          gesture.current = { startY: event.clientY, startedAt: now };
          setPressedAt(now);
          setHolding(false);
          start(false, "send");
        },
        onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
          const hold = gesture.current;
          if (!hold || !recordingRef.current || recordingRef.current.locked) return;
          const travel = Math.max(0, hold.startY - event.clientY);
          if (travel >= LOCK_DISTANCE_PX) {
            lock();
            return;
          }
          setLift(travel);
        },
        onPointerUp: () => {
          const hold = gesture.current;
          gesture.current = null;
          setLift(0);
          setPressedAt(null);
          setHolding(false);
          if (!hold || !recordingRef.current || recordingRef.current.locked) return;
          // A tap keeps the recording the press already started, now as hands-free dictation.
          if (Date.now() - hold.startedAt < TAP_MS) lock("draft");
          else submit();
        },
        onPointerCancel: () => {
          if (!gesture.current) return;
          gesture.current = null;
          if (!recordingRef.current?.locked) cancel();
        },
      }),
      onClick: (event: { detail: number }) => {
        // Pointer presses are handled above where release sends; a key press has detail 0.
        if (event.detail === 0 || !sendOnRelease) startDictation();
      },
      onContextMenu: (event: { preventDefault: () => void }) => event.preventDefault(),
    },
  };
}

/**
 * Cmd/Ctrl+D in the message field starts dictation, like a key press on the mic, and ends it
 * when pressed again. The field hides while recording, so the key is heard window-wide. Focus
 * returns to the field when a recording ends with nothing else focused.
 */
export function useDictationKeys(
  talk: ReturnType<typeof useHoldToTalk>,
  field: RefObject<HTMLTextAreaElement | null>,
  available: boolean,
) {
  const latest = useRef({ talk, available });
  latest.current = { talk, available };
  useEventListener(window, "keydown", (event) => {
    if (event.repeat || event.altKey || event.shiftKey || event.key?.toLowerCase() !== "d") return;
    if (!primaryModifier(event, isApplePlatform())) return;
    const { talk, available } = latest.current;
    if (talk.recording) {
      // Pressed while typing elsewhere, it belongs to that field rather than this recording.
      if (!talk.recording.locked || talk.transcribing) return;
      if (isEditableTarget(event.target) || hasOpenDialog(document)) return;
      event.preventDefault();
      talk.submit();
    } else if (available && document.activeElement === field.current) {
      event.preventDefault();
      talk.startDictation();
    }
  });
  const recording = talk.recording !== null;
  const wasRecording = useRef(false);
  useEffect(() => {
    const ended = wasRecording.current && !recording;
    wasRecording.current = recording;
    const active = document.activeElement;
    if (ended && (!active || active === document.body)) field.current?.focus();
  }, [recording, field]);
}

function useSeconds(since: number): number {
  const now = useNow(500);
  return Math.max(0, Math.floor((now - since) / 1000));
}

/** Takes the text field's place while recording: a live dot, the time, and what was heard. */
export function HoldToTalkStrip({ talk }: { talk: ReturnType<typeof useHoldToTalk> }) {
  const { t } = useLingui();
  const startedAt = talk.recording?.startedAt ?? Date.now();
  const seconds = useSeconds(startedAt);
  if (!talk.recording) return null;
  const hint = talk.transcribing
    ? t`Transcribing…`
    : talk.recording.locked || !talk.holding
      ? t`Listening…`
      : t`Slide up to lock`;
  return (
    <div
      data-testid="hold-to-talk-strip"
      className="flex min-h-6 min-w-0 flex-1 items-center gap-2.5 py-0.5 text-body"
    >
      <span
        aria-hidden="true"
        className="size-2 shrink-0 rounded-full bg-destructive motion-safe:animate-pulse"
      />
      <span className="shrink-0 tabular-nums text-foreground/80">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </span>
      {/* The words change many times a second, so only the state is announced (see `status`). */}
      <span
        className={cn("truncate", talk.transcript ? "text-foreground" : "text-muted-foreground")}
        dir="auto"
        aria-hidden="true"
      >
        {talk.transcript || hint}
      </span>
    </div>
  );
}

/** Recording ended in a lock or a tap: Discard and the one control that finishes. */
function LockedControls({ talk }: { talk: ReturnType<typeof useHoldToTalk> }) {
  const { t } = useLingui();
  const finish = useRef<HTMLButtonElement>(null);
  // The mic that had focus is gone, so focus moves to the control that finishes.
  useEffect(() => {
    finish.current?.focus();
  }, []);
  const drafting = talk.recording?.intent === "draft";
  const label = drafting ? t`Stop dictating` : t`Send recording`;
  return (
    <>
      <IconTooltip label={t`Discard recording`}>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t`Discard recording`}
          onClick={talk.cancel}
          className="shrink-0 rounded-full text-muted-foreground hover:text-foreground"
        >
          <Trash2 size={16} strokeWidth={1.8} />
        </Button>
      </IconTooltip>
      <IconTooltip label={label}>
        <Button
          ref={finish}
          size="icon"
          aria-label={label}
          disabled={talk.transcribing}
          onClick={talk.submit}
          className="shrink-0 rounded-full shadow-sm"
        >
          {drafting ? (
            <Check size={16} strokeWidth={2.2} />
          ) : (
            <ArrowUp size={16} strokeWidth={2.2} />
          )}
        </Button>
      </IconTooltip>
    </>
  );
}

/** The microphone button, plus the lock target above it and Discard/finish once locked. */
export function HoldToTalkControls({
  talk,
  disabled,
}: {
  talk: ReturnType<typeof useHoldToTalk>;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const { recording } = talk;
  if (recording?.locked) return <LockedControls talk={talk} />;
  const held = recording !== null && talk.holding;
  return (
    <span className="relative inline-flex">
      {held ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-full left-1/2 mb-3 flex flex-col items-center gap-0.5 rounded-full border border-border bg-card px-2 py-2 text-muted-foreground shadow-md transition-transform"
          style={{ transform: `translate(-50%, ${-talk.lift}px)` }}
        >
          <Lock size={14} strokeWidth={1.8} />
          <ChevronUp size={14} strokeWidth={1.8} className="motion-safe:animate-bounce" />
        </span>
      ) : null}
      {talk.notice && !recording ? (
        <span
          role="alert"
          className="pointer-events-none absolute bottom-full end-0 mb-2 w-max max-w-64 rounded-lg border border-border bg-card px-2.5 py-1.5 text-label text-foreground shadow-md"
        >
          {talk.notice}
        </span>
      ) : null}
      <IconTooltip label={talk.sendOnRelease ? t`Tap to dictate, hold to send` : t`Dictate`}>
        <Button
          variant="outline"
          size="icon"
          aria-label={t`Dictate`}
          aria-keyshortcuts={isApplePlatform() ? "Meta+D" : "Control+D"}
          disabled={disabled}
          {...talk.buttonProps}
          className={cn(
            "shrink-0 touch-none select-none rounded-full text-foreground/75 motion-reduce:transition-none [-webkit-touch-callout:none]",
            // The pointer is over the button while holding, so the outline variant's hover
            // colours (a grey fill in dark, dark text) must not win over the recording red.
            held &&
              "scale-125 border-destructive-fill bg-destructive-fill text-destructive-foreground hover:bg-destructive-fill hover:text-destructive-foreground dark:hover:bg-destructive-fill",
          )}
        >
          <Mic size={16} strokeWidth={1.8} />
        </Button>
      </IconTooltip>
    </span>
  );
}
