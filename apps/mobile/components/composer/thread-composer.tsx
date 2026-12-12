import type { MenuAction } from "@expo/ui/community/menu";
import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { AgentSkillCatalogEntry } from "@rakazo/contracts";
import type {
  buildComposerMentionOptions,
  ComposerMention,
  ComposerMentionBinding,
  ComposerMentionQuery,
  ComposerMentionRange,
  SlashActionId,
} from "@rakazo/core";
import {
  bindComposerMention,
  clampMentionHighlightIndex,
  composerMentionQuery,
  composerMentionSegments,
  composerMentionsForPrompt,
  composerSelectedMentions,
  composerSlashOptions,
  composerSlashQuery,
  filterComposerMentionTargets,
  removeComposerSlashQuery,
  resolveComposerMentionBackspace,
  resolveComposerMentionEdit,
  resolveMentionPickerKey,
  serializeComposerPrompt,
} from "@rakazo/core";
import { MAX_FONT_SCALE, typeScale } from "@rakazo/ui-tokens";
import type { Ref } from "react";
import { useContext, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import type { ScrollViewInstance, TextInputInstance } from "react-native";
import {
  AppState,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { floatingShadow } from "../../lib/appearance/elevation";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import { useComposerDictation } from "../../lib/composer/composer-dictation";
import type { ComposerDraftScope } from "../../lib/composer/composer-draft";
import { readComposerDraft, writeComposerDraft } from "../../lib/composer/composer-draft";
import { useComposerHardwareEnterPreference } from "../../lib/composer/composer-enter-to-send-preference";
import type { ComposerModel } from "../../lib/composer/composer-model";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native/native";
import type { ComposerSnapshot } from "../../lib/thread/send/thread-feedback";
import { MenuView } from "../menus/menu-view";
import { NativeSymbol } from "../native/native-symbol";
import { ComposerAccessory } from "./composer-accessory";
import { ComposerCircleButton } from "./composer-circle-button";
import { ComposerKeyboard } from "./composer-keyboard";
import { ComposerMentionPicker } from "./composer-mention-picker";
import { ModelChip } from "./composer-model-chip";
import { ComposerSlashPicker } from "./composer-slash-picker";
import { ComposerToolRow } from "./composer-tool-row";
import { DictationBar } from "./dictation-bar";

type NativeEdit = {
  beforeText: string;
  afterText: string;
  bindings: ComposerMentionBinding[];
  beforeSelections: ComposerMentionRange[];
  /** Start of the mention that was selected when the edit began. */
  selectedMention: number | null;
};

export type ThreadComposerHandle = {
  snapshot: () => ComposerSnapshot;
  reset: () => void;
  insert: (text: string) => void;
  /** A page's reply, added on the same line as the web composer does. */
  addReply: (text: string) => void;
};

const DRAFT_SAVE_DELAY_MS = 500;
const MENTION_PICKER_MAX_ROWS = 5;
/** The controls include their own transparent touch area. Align the input to the card inset. */
const CARD_INSET = 8;
const TEXT_INSET = shape.row.paddingHorizontal - CARD_INSET;
/** One line of text in the box, in points before Dynamic Type scales it. */
const LINE_HEIGHT = typeScale.body.lineHeight;
const INPUT_PADDING = 8;

function samePickerQuery(first: ComposerMentionQuery | null, second: ComposerMentionQuery | null) {
  return (
    first?.start === second?.start && first?.end === second?.end && first?.query === second?.query
  );
}

type SendFailure = { message: string; retryable: boolean };

type ThreadComposerProps = {
  ref: Ref<ThreadComposerHandle>;
  /** Where the unsent text is kept; without it the draft lives only while mounted. */
  draftScope?: ComposerDraftScope;
  onMentionRequested?: () => void;
  agentSkills: AgentSkillCatalogEntry[];
  composerMentionTargets: ReturnType<typeof buildComposerMentionOptions>;
  composerPrompt: string;
  replyTargetId?: string;
  replyQuote: string | null;
  attachmentIds: string[];
  botId?: string;
  onCall: boolean;
  sending: boolean;
  attachActions: MenuAction[];
  attachFrom: (source: string) => void;
  send: () => Promise<SendFailure | undefined>;
  startVoiceCall: () => Promise<void>;
  /** Set while the bot replies: Stop replaces the disabled Send button. */
  stop?: { onPress: () => void; pending: boolean };
  onSlashAction: (action: SlashActionId) => void;
  /** The composer holds no text: the last of it was deleted or sent. */
  onEmptied?: () => void;
  /** The chat's model, shown in the box when the person turned the model picker on. */
  model?: ComposerModel;
};

export function ThreadComposer({
  ref,
  draftScope,
  onMentionRequested,
  agentSkills,
  composerMentionTargets,
  composerPrompt,
  replyTargetId,
  replyQuote,
  attachmentIds,
  botId,
  onCall,
  sending,
  attachActions,
  attachFrom,
  send,
  startVoiceCall,
  stop,
  onSlashAction,
  onEmptied,
  model,
}: ThreadComposerProps) {
  const tokens = useMobileTokens();
  const mentionStyle = (selected: boolean) => ({
    color: tokens.composerForeground,
    backgroundColor: tokens.composerHover,
    textDecorationLine: "underline" as const,
    fontWeight: selected ? ("600" as const) : undefined,
  });
  const { fontScale } = useWindowDimensions();
  // The input text stops growing at MAX_FONT_SCALE, so its height limits stop there too.
  const textScale = Math.min(fontScale, MAX_FONT_SCALE);
  const minInputHeight = 2 * LINE_HEIGHT * textScale;
  const minEditorHeight = minInputHeight + 2 * INPUT_PADDING;
  const [focused, setFocused] = useState(false);
  const colorScheme = useResolvedAppearance();
  const { t } = useLingui();
  const inputRef = useRef<TextInputInstance>(null);
  const [saved] = useState(() => readComposerDraft(draftScope));
  const [draft, setDraft] = useState(saved.text);
  // The reply being written and the draft's attachments, shown in the card above the text.
  const accessory = useContext(ComposerAccessory);
  const draftRef = useRef(saved.text);
  const nativeSelection = useRef({ start: saved.text.length, end: saved.text.length });
  const completedSelection = useRef<number | null>(null);
  const [selection, setSelection] = useState<{ start: number; end: number }>();
  const [mentionQuery, setMentionQuery] = useState<ComposerMentionQuery | null>(null);
  const [slashQuery, setSlashQuery] = useState<ComposerMentionQuery | null>(null);
  const [mentionBindings, setMentionBindings] = useState(saved.bindings);
  const bindingsRef = useRef(saved.bindings);
  const selectionHistory = useRef<ComposerMentionRange[]>([]);
  const pendingNativeEdit = useRef<NativeEdit | null>(null);
  const [selectedMention, setSelectedMention] = useState<number | null>(null);
  const selectedMentionRef = useRef<number | null>(null);
  function selectMention(start: number | null) {
    selectedMentionRef.current = start;
    setSelectedMention(start);
  }
  function updateBindings(next: ComposerMentionBinding[]) {
    bindingsRef.current = next;
    setMentionBindings(next);
  }
  const [selectedSkill, setSelectedSkill] = useState<AgentSkillCatalogEntry | null>(null);
  // Dictated words follow the text that was there when the mic opened. Once someone edits the
  // box meanwhile, later words are dropped instead of overwriting the edit.
  const dictatedBase = useRef<string | null>(null);
  const dictated = useRef("");
  function showDictation(words: string, final = false) {
    let base = dictatedBase.current;
    if (base === null) return;
    // Live words never overwrite an edit; a provider's one-off transcript joins the edited text.
    if (draftRef.current !== dictated.current) {
      if (!final) return;
      base = draftRef.current;
    }
    const next = !words ? base : base.trim() ? `${base.trimEnd()} ${words}` : words;
    dictated.current = next;
    draftRef.current = next;
    setDraft(next);
    const end = next.length;
    pendingNativeEdit.current = null;
    nativeSelection.current = { start: end, end };
    selectionHistory.current = [nativeSelection.current];
    completedSelection.current = null;
    setSelection(nativeSelection.current);
    setMentionQuery(null);
    setSlashQuery(null);
  }
  const dictation = useComposerDictation({ disabled: onCall, onWords: showDictation });
  const recording = dictation.status !== "idle";
  function toggleDictation() {
    if (dictation.status === "idle") {
      dictatedBase.current = draftRef.current;
      dictated.current = draftRef.current;
    }
    dictation.toggle();
  }
  /** Drops the recording and any words it already put in the box. */
  function discardDictation() {
    const base = dictatedBase.current;
    dictation.cancel();
    if (base !== null && draftRef.current === dictated.current) showDictation("");
    dictatedBase.current = null;
  }
  const [sendAfterDictation, setSendAfterDictation] = useState(false);
  const [failure, setFailure] = useState<SendFailure | null>(null);
  const attached = attachmentIds.join(",");
  useEffect(() => {
    setFailure(null);
  }, [draft, selectedSkill, attached, replyTargetId, replyQuote]);
  async function submit() {
    // Once the outbox accepts a message its own retry UI holds the original nonce.
    // Only failures before acceptance leave a draft here to send again.
    setFailure(null);
    const failed = await send();
    if (failed && draftRef.current === draft) setFailure(failed);
  }
  function sendOrFinish() {
    if (recording) dictation.finish(() => setSendAfterDictation(true));
    else void submit();
  }
  // Saving waits for a pause in typing; closing the conversation or leaving the app saves at once.
  const pendingSave = useRef<(() => boolean) | null>(null);
  function flushDraftSave() {
    if (pendingSave.current?.()) pendingSave.current = null;
  }
  useEffect(() => {
    if (!draftScope) return;
    pendingSave.current = () => writeComposerDraft(draftScope, draft, mentionBindings);
    // An emptied composer, such as after a send, forgets the draft right away.
    if (!draft) flushDraftSave();
  }, [draftScope, draft, mentionBindings]);
  // Each edit starts the pause again.
  const draftEdit = useMemo(() => ({}), [draftScope, draft, mentionBindings]);
  useTimeout(flushDraftSave, draftScope && draft ? DRAFT_SAVE_DELAY_MS : null, draftEdit);
  useEffect(() => {
    if (!draft) onEmptied?.();
  }, [draft, onEmptied]);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") flushDraftSave();
    });
    return () => {
      subscription.remove();
      flushDraftSave();
    };
  }, []);
  useImperativeHandle(ref, () => ({
    snapshot: () => ({
      promptText: serializeComposerPrompt(draft, selectedSkill),
      mentions: composerMentionsForPrompt(draft, selectedSkill, mentionBindings),
      skill: selectedSkill,
      replyTargetId,
      replyQuote,
      attachmentIds,
    }),
    reset: () => {
      dictation.cancel();
      // Empty the native field as well. It measures its height from the text it last reported,
      // so clearing only the draft would leave it as tall as the message just sent.
      inputRef.current?.clear();
      draftRef.current = "";
      setDraft("");
      nativeSelection.current = { start: 0, end: 0 };
      completedSelection.current = null;
      setSelection({ start: 0, end: 0 });
      setMentionQuery(null);
      setSlashQuery(null);
      setSelectedSkill(null);
      updateBindings([]);
      selectMention(null);
      selectionHistory.current = [];
      pendingNativeEdit.current = null;
    },
    insert: (text) => {
      setSlashQuery(null);
      setMentionQuery(null);
      // A delayed selection must not replay the edit from before the share.
      pendingNativeEdit.current = null;
      const current = draftRef.current;
      draftRef.current = current ? `${current}\n${text}` : text;
      setDraft(draftRef.current);
    },
    addReply: (text) => {
      setSlashQuery(null);
      setMentionQuery(null);
      const current = draftRef.current;
      draftRef.current = current.trim() ? `${current.trimEnd()} ${text}` : text;
      setDraft(draftRef.current);
      // Typing continues after the reply, not where the caret was left earlier.
      const end = draftRef.current.length;
      pendingNativeEdit.current = null;
      nativeSelection.current = { start: end, end };
      selectionHistory.current = [nativeSelection.current];
      completedSelection.current = null;
      setSelection(nativeSelection.current);
    },
  }));
  const mentionOptions = useMemo(() => {
    if (mentionQuery === null || composerMentionTargets.length === 0) return [];
    return filterComposerMentionTargets(composerMentionTargets, mentionQuery.query).slice(
      0,
      MENTION_PICKER_MAX_ROWS,
    );
  }, [composerMentionTargets, mentionQuery]);
  function slashActionLabel(id: SlashActionId) {
    switch (id) {
      case "chat-settings":
        return t`Chat Settings`;
      case "settings-general":
        return t`Settings: General`;
      case "settings-usage":
        return t`Settings: Usage`;
    }
  }
  const { skills: slashSkillOptions, actions: slashActionOptions } =
    slashQuery !== null && mentionQuery === null
      ? composerSlashOptions(slashQuery, agentSkills, (action) => slashActionLabel(action.id))
      : { skills: [], actions: [] };
  const pickerScroll = useRef<ScrollViewInstance>(null);
  const pickerRowOffsets = useRef<number[]>([]);
  const [pickerIndex, setPickerIndex] = useState<number | null>(null);
  const optionCount = mentionOptions.length || slashSkillOptions.length + slashActionOptions.length;
  const activePickerIndex =
    pickerIndex === null ? null : clampMentionHighlightIndex(pickerIndex, optionCount);

  function updatePickerQueries(value: string, start: number, end = start) {
    // One skill per message: a chosen skill keeps the slash menu closed.
    const nextSlash = selectedSkill
      ? null
      : composerSlashQuery(value, start, end, bindingsRef.current);
    // A mention selected by a backspace is waiting to be deleted, not re-picked.
    const nextMention =
      selectedMentionRef.current !== null
        ? null
        : composerMentionQuery(
            value,
            start,
            end,
            [...composerMentionTargets, ...composerSelectedMentions(bindingsRef.current)],
            bindingsRef.current,
          );
    if (!samePickerQuery(mentionQuery, nextMention) || !samePickerQuery(slashQuery, nextSlash)) {
      setPickerIndex(null);
    }
    if (nextMention) onMentionRequested?.();
    setSlashQuery(nextSlash);
    setMentionQuery(nextMention);
  }

  function updateDraft(nativeValue: string) {
    // Native text changes can arrive before their selection event. Infer the end
    // of the changed span so the picker never reads the previous caret position.
    const previous = draftRef.current;
    // The native input can report the text it already shows again, for instance after the
    // composer moved its caret. That is no edit, and the caret it implies would be the end.
    if (nativeValue === previous) return;
    let prefix = 0;
    while (
      prefix < previous.length &&
      prefix < nativeValue.length &&
      previous[prefix] === nativeValue[prefix]
    ) {
      prefix += 1;
    }
    let suffix = 0;
    while (
      suffix < previous.length - prefix &&
      suffix < nativeValue.length - prefix &&
      previous[previous.length - suffix - 1] === nativeValue[nativeValue.length - suffix - 1]
    ) {
      suffix += 1;
    }
    const edit = {
      beforeText: previous,
      afterText: nativeValue,
      bindings: bindingsRef.current,
      beforeSelections: [nativeSelection.current, ...selectionHistory.current.toReversed()],
      selectedMention: selectedMentionRef.current,
    };
    pendingNativeEdit.current = edit;
    selectionHistory.current = [];
    const { text: value, caret: widenedCaret } = applyNativeEdit(edit, nativeSelection.current);
    const caret = widenedCaret ?? nativeValue.length - suffix;
    if (widenedCaret !== null) nativeSelection.current = { start: caret, end: caret };
    setSelection(widenedCaret === null ? undefined : nativeSelection.current);
    updatePickerQueries(value, caret);
  }

  function applyNativeEdit(edit: NativeEdit, after: ComposerMentionRange) {
    const hints = { before: edit.beforeSelections, after };
    const resolved = resolveComposerMentionBackspace(
      edit.beforeText,
      edit.afterText,
      edit.bindings,
      hints,
      edit.selectedMention,
    ) ?? {
      ...resolveComposerMentionEdit(edit.beforeText, edit.afterText, edit.bindings, hints),
      selected: null,
    };
    selectMention(resolved.selected);
    updateBindings(resolved.bindings);
    draftRef.current = resolved.text;
    setDraft(resolved.text);
    completedSelection.current = null;
    return resolved;
  }

  function insertMention(mention: ComposerMention) {
    if (!mentionQuery) return;
    const next = bindComposerMention(draftRef.current, mentionQuery, mention, bindingsRef.current);
    pendingNativeEdit.current = null;
    updateBindings(next.bindings);
    selectMention(null);
    draftRef.current = next.text;
    setDraft(next.text);
    nativeSelection.current = { start: next.caret, end: next.caret };
    selectionHistory.current = [nativeSelection.current];
    completedSelection.current = next.caret;
    setSelection(nativeSelection.current);
    setMentionQuery(null);
    inputRef.current?.focus();
  }

  /** Takes the `/query` out of the draft, keeping the words and mentions around it. */
  function removeSlashQuery(): boolean {
    if (!slashQuery) return false;
    const next = removeComposerSlashQuery(draftRef.current, slashQuery, bindingsRef.current);
    draftRef.current = next.text;
    setDraft(next.text);
    nativeSelection.current = { start: next.caret, end: next.caret };
    completedSelection.current = null;
    setSelection(nativeSelection.current);
    updateBindings(next.bindings);
    selectMention(null);
    selectionHistory.current = [];
    pendingNativeEdit.current = null;
    setSlashQuery(null);
    return true;
  }

  function insertSkill(skill: AgentSkillCatalogEntry) {
    if (removeSlashQuery()) setSelectedSkill(skill);
  }

  function runSlashAction(action: SlashActionId) {
    if (removeSlashQuery()) onSlashAction(action);
  }

  const canSend = Boolean(draft.trim()) || selectedSkill !== null || attachmentIds.length > 0;
  useEffect(() => {
    if (!sendAfterDictation || recording) return;
    setSendAfterDictation(false);
    if (canSend) void submit();
  }, [sendAfterDictation, recording]);
  // Sending resets the box, so words still being transcribed wait; send while the mic is open
  // stops it and sends once its words are in.
  const sendBlocked =
    sending ||
    sendAfterDictation ||
    dictation.status === "transcribing" ||
    (!canSend && dictation.status === "idle");

  const enterToSend = useComposerHardwareEnterPreference();
  function onHardwareKey(key: string) {
    const action = resolveMentionPickerKey({
      key: key === "CommandEnter" ? "Enter" : key,
      metaKey: key === "CommandEnter",
      optionCount,
      highlightedIndex: activePickerIndex ?? (key === "ArrowDown" ? optionCount - 1 : 0),
      enterToSend,
    });
    switch (action.type) {
      case "complete": {
        const mention = mentionOptions[action.index];
        const skill = slashSkillOptions[action.index];
        const slashAction = slashActionOptions[action.index - slashSkillOptions.length];
        if (mention) insertMention(mention);
        else if (skill) insertSkill(skill);
        else if (slashAction) runSlashAction(slashAction.id);
        break;
      }
      case "move":
        setPickerIndex(action.index);
        pickerScroll.current?.scrollTo({ y: pickerRowOffsets.current[action.index] ?? 0 });
        break;
      case "dismiss":
        completedSelection.current = nativeSelection.current.start;
        setMentionQuery(null);
        setSlashQuery(null);
        break;
      case "send":
        if (!sendBlocked) sendOrFinish();
        break;
    }
  }

  const sendButton = (
    <ComposerCircleButton
      tone="ink"
      label={t`Send`}
      ios="arrow.up"
      android="arrow-up"
      disabled={sendBlocked}
      haptic
      onPress={sendOrFinish}
    />
  );

  return (
    <>
      {mentionOptions.length ? (
        <ComposerMentionPicker
          mentions={mentionOptions}
          scrollRef={pickerScroll}
          highlightedIndex={activePickerIndex}
          onRowLayout={(index, y) => {
            pickerRowOffsets.current[index] = y;
          }}
          onPick={insertMention}
        />
      ) : null}
      {slashSkillOptions.length || slashActionOptions.length ? (
        <ComposerSlashPicker
          skills={slashSkillOptions}
          actions={slashActionOptions}
          actionLabel={slashActionLabel}
          highlightedIndex={activePickerIndex}
          scrollRef={pickerScroll}
          onRowLayout={(index, y) => {
            pickerRowOffsets.current[index] = y;
          }}
          onPickSkill={insertSkill}
          onPickAction={runSlashAction}
        />
      ) : null}
      {/* One card: what the message replies to or attaches, the text, then a row of tools. */}
      {failure ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8 }}>
          <NativeSymbol
            ios="exclamationmark.circle"
            android="alert-circle-outline"
            size={18}
            color={tokens.destructive}
          />
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
            style={{ flex: 1, ...typeScale.caption, color: tokens.destructive }}
          >
            {failure.message}
          </Text>
          {failure.retryable ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t`Send again`}
              disabled={sendBlocked}
              accessibilityState={{ disabled: sendBlocked }}
              onPress={sendOrFinish}
              style={dimOnPress({
                minHeight: shape.circle.height,
                maxWidth: "40%",
                justifyContent: "center",
              })}
            >
              <Text style={{ ...typeScale.label, color: tokens.link }}>{t`Send again`}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <View
        testID="composer-field"
        onFocusCapture={() => setFocused(true)}
        onBlurCapture={() => setFocused(false)}
        pointerEvents={sending ? "none" : "auto"}
        accessibilityState={{ disabled: sending }}
        style={{
          ...shape.composer,
          ...floatingShadow(colorScheme),
          backgroundColor: sending ? tokens.composerHover : tokens.composer,
          ...(focused &&
            !sending && { outlineWidth: 2, outlineOffset: 3, outlineColor: tokens.ring }),
          // The keyboard-adjusted parent supplies the height. Preserve two lines and the tools
          // while long drafts and accessories scroll independently above the keyboard.
          flexShrink: 1,
          justifyContent: "flex-end",
          minHeight: minEditorHeight + shape.circle.height + 2 * CARD_INSET,
          marginTop: 8,
          paddingTop: CARD_INSET,
          paddingStart: CARD_INSET,
          paddingEnd: CARD_INSET,
          paddingBottom: CARD_INSET,
        }}
      >
        {accessory || selectedSkill ? (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={{ flexGrow: 0, flexShrink: 1 }}
            contentContainerStyle={{ gap: 6 }}
          >
            {accessory}
            {selectedSkill ? (
              <View
                testID="skill-chip"
                style={{
                  ...shape.pill,
                  alignSelf: "flex-start",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  backgroundColor: tokens.composerHover,
                  paddingStart: 12,
                  maxWidth: "100%",
                }}
              >
                <NativeSymbol
                  ios="cube"
                  android="cube-outline"
                  size={13}
                  color={tokens.composerMuted}
                />
                <Text
                  numberOfLines={1}
                  style={{ ...typeScale.label, color: tokens.composerForeground, flexShrink: 1 }}
                >
                  {selectedSkill.name}
                </Text>
                <ComposerCircleButton
                  tone="plain"
                  label={t`Remove skill ${ph({ name: selectedSkill.name })}`}
                  ios="xmark"
                  android="close"
                  glyphSize={12}
                  size={28}
                  onPress={() => {
                    setSelectedSkill(null);
                    setSlashQuery(
                      composerSlashQuery(
                        draftRef.current,
                        nativeSelection.current.start,
                        nativeSelection.current.end,
                        bindingsRef.current,
                      ),
                    );
                  }}
                />
              </View>
            ) : null}
          </ScrollView>
        ) : null}
        <ComposerKeyboard
          enterEnabled={enterToSend || optionCount > 0}
          commandEnterEnabled={!sendBlocked}
          pickerOpen={optionCount > 0}
          onHardwareKey={(event) => onHardwareKey(event.nativeEvent.key)}
          style={{
            flexShrink: 1,
            minHeight: minEditorHeight,
            paddingHorizontal: TEXT_INSET,
          }}
        >
          <Pressable
            accessible={false}
            onPress={() => inputRef.current?.focus()}
            style={dimOnPress({
              flexGrow: 1,
              flexShrink: 1,
              justifyContent: "center",
              // Keep the inset outside the scrolling native input: iOS can scroll its
              // padding out of view, leaving a partially visible line at the edge.
              paddingVertical: INPUT_PADDING,
            })}
          >
            {!draft && !selectedSkill ? (
              <Text
                numberOfLines={1}
                importantForAccessibility="no"
                accessibilityElementsHidden
                accessible={false}
                pointerEvents="none"
                style={{
                  position: "absolute",
                  start: 0,
                  end: 0,
                  ...typeScale.body,
                  top: INPUT_PADDING,
                  color: tokens.composerMuted,
                }}
              >
                {composerPrompt}
              </Text>
            ) : null}
            <TextInput
              ref={inputRef}
              // The iOS file-drop module attaches images pasted into this field only.
              testID="chat-composer"
              onChangeText={updateDraft}
              selection={selection}
              onSelectionChange={(event) => {
                const next = event.nativeEvent.selection;
                const pending = pendingNativeEdit.current;
                if (pending) {
                  pendingNativeEdit.current = null;
                  const shown = draftRef.current;
                  const resolved = applyNativeEdit(pending, next);
                  if (resolved.caret !== null || resolved.text !== shown) {
                    nativeSelection.current =
                      resolved.caret === null
                        ? next
                        : { start: resolved.caret, end: resolved.caret };
                    selectionHistory.current = [nativeSelection.current];
                    setSelection(nativeSelection.current);
                    updatePickerQueries(
                      resolved.text,
                      nativeSelection.current.start,
                      nativeSelection.current.end,
                    );
                    return;
                  }
                }
                selectionHistory.current = [...selectionHistory.current.slice(-3), next];
                nativeSelection.current = next;
                // Moving the caret out of a selected mention and its trailing space deselects it. The
                // caret may still report the character a backspace is about to delete.
                const selectedBinding = bindingsRef.current.find(
                  (binding) => binding.start === selectedMentionRef.current,
                );
                if (
                  selectedBinding &&
                  !(
                    next.start === next.end &&
                    next.start > selectedBinding.start &&
                    next.start <=
                      selectedBinding.end + (draftRef.current[selectedBinding.end] === " " ? 1 : 0)
                  )
                ) {
                  selectMention(null);
                }
                setSelection(undefined);
                if (
                  next.start === completedSelection.current &&
                  next.end === completedSelection.current
                ) {
                  return;
                }
                completedSelection.current = null;
                updatePickerQueries(draftRef.current, next.start, next.end);
              }}
              accessibilityLabel={composerPrompt}
              accessibilityHint={
                failure?.message ?? t`Type @ to mention a person or / for a command.`
              }
              editable={!sending}
              onKeyPress={(event) => {
                if (
                  event.nativeEvent.key === "Backspace" &&
                  draft.length === 0 &&
                  selectedSkill !== null
                ) {
                  setSelectedSkill(null);
                }
              }}
              keyboardAppearance={colorScheme}
              cursorColor={tokens.composerForeground}
              multiline
              scrollEnabled
              textAlignVertical="top"
              blurOnSubmit={false}
              style={{
                color: tokens.composerForeground,
                ...typeScale.body,
                padding: 0,
                // Native text and lineHeight scale with Dynamic Type; the viewport must too.
                minHeight: minInputHeight,
                maxHeight: 192,
                flexShrink: 1,
                writingDirection: "auto",
              }}
            >
              {composerMentionSegments(draft, mentionBindings).map((segment, index) => (
                <Text
                  key={index}
                  style={
                    segment.binding
                      ? mentionStyle(segment.binding.start === selectedMention)
                      : undefined
                  }
                >
                  {segment.text}
                </Text>
              ))}
            </TextInput>
          </Pressable>
        </ComposerKeyboard>
        <View
          accessibilityElementsHidden={sending}
          importantForAccessibility={sending ? "no-hide-descendants" : "auto"}
          style={{ flexDirection: "row", alignItems: "center", opacity: sending ? 0.45 : 1 }}
        >
          <MenuView
            align="start"
            separateLast
            actions={attachActions}
            colorScheme={colorScheme}
            onPressAction={(event) => attachFrom(event.nativeEvent.event)}
          >
            <View
              accessible
              accessibilityRole="button"
              accessibilityLabel={t`Attach file`}
              style={{ ...shape.circle, alignItems: "center", justifyContent: "center" }}
            >
              <NativeSymbol ios="plus" android="add" size={22} color={tokens.composerForeground} />
            </View>
          </MenuView>
          <ComposerToolRow
            mode={recording ? "dictation" : "tools"}
            style={{
              flex: 1,
              minWidth: 0,
              flexDirection: "row",
              alignItems: "center",
            }}
          >
            {dictation.status !== "idle" ? (
              <DictationBar
                status={dictation.status}
                onLevel={dictation.onLevel}
                onCancel={discardDictation}
                onStop={toggleDictation}
              >
                {sendButton}
              </DictationBar>
            ) : (
              <>
                <View style={{ flexGrow: 1 }} />
                {model ? <ModelChip model={model} /> : null}
                {!canSend && !stop && botId && !onCall ? (
                  <ComposerCircleButton
                    tone="plain"
                    label={t`Call`}
                    ios="waveform"
                    android="pulse-outline"
                    onPress={() => void startVoiceCall()}
                  />
                ) : null}
                {onCall ? null : (
                  <ComposerCircleButton
                    tone="plain"
                    label={t`Dictate`}
                    ios="mic"
                    android="mic-outline"
                    glyphSize={20}
                    haptic
                    onPress={toggleDictation}
                  />
                )}
                {/* Keep the pressable and its native symbol mounted as the action changes. */}
                {!canSend && stop && !onCall ? (
                  <ComposerCircleButton
                    tone="ink"
                    label={t`Stop`}
                    ios="stop.fill"
                    android="stop"
                    glyphSize={14}
                    disabled={stop.pending}
                    onPress={stop.onPress}
                  />
                ) : (
                  sendButton
                )}
              </>
            )}
          </ComposerToolRow>
        </View>
      </View>
    </>
  );
}
