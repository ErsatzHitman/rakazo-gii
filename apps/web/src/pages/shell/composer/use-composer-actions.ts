import { useLingui } from "@lingui/react/macro";
import type {
  Bot,
  ComputerStatus,
  LoginFieldInput,
  Me,
  MessageReaction,
  ThreadMessage,
  ThreadSnapshot,
} from "@rakazo/contracts";
import {
  attachmentMaxBytes,
  attachmentMaxCount,
  attachmentSizeLabel,
  isAttachmentImageMimeType,
  messageTextFits,
  THREAD_MESSAGE_TEXT_MAX_LENGTH,
} from "@rakazo/contracts";
import type { ComposerMention } from "@rakazo/core";
import {
  applyThreadSendReceipt,
  attachmentsForThread,
  canRetryRun,
  foldPeerReplies,
  inferAttachmentMimeType,
  isImageInputConfirmation,
  isNetworkFailure,
  newClientId,
  resolveComposerSendPlan,
} from "@rakazo/core";
import type { RefObject } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readSeenRunErrorIds, rememberSeenRunErrorId } from "../../../lib/chat/run-error-storage";
import { setComposerUnsavedWork } from "../../../lib/composer/composer-draft";
import {
  readFileAsBase64,
  revokePendingAttachmentPreviews,
  usePendingAttachmentPreviewCleanup,
} from "../../../lib/composer/pending-attachments";
import type { PendingSend } from "../../../lib/composer/pending-send";
import {
  newestMessageSeq,
  withoutDeliveredSends,
  withPendingSends,
} from "../../../lib/composer/pending-send";
import { canPrepareImage, prepareImage } from "../../../lib/composer/prepare-image";
import type { PageSession } from "../../../lib/pages/pages";
import { requestBrowserNotificationPermission } from "../../../lib/platform/browser-notifications";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import type { createSpaceRpc } from "../../../lib/query/rpc";
import { clearActiveThreadRuns, threadRunError } from "../../../lib/query/thread-events";
import { errorText } from "../../../lib/query/user-error";
import type { PendingAttachment } from "../chat/chat-shared";

type ThreadRefresh = RefObject<(id: string) => Promise<ThreadSnapshot>>;

type RetryTarget = { botId: string; runId: string };

/**
 * What the composer sends and the chat actions beside it: attachments, replies, send, stop,
 * answers, reactions, and the errors they leave.
 */
export function useComposerActions({
  rpc,
  pageSession,
  activeId,
  activeBotId,
  botsRef,
  bootstrapMe,
  activeSnapshot,
  refreshBots,
  refreshThreadRef,
  updateSnapshot,
  terminalRunReceipts,
  computerRef,
  commitComputer,
  clearReadBoundary,
  flushPendingBrowserNotifications,
}: {
  rpc: ReturnType<typeof createSpaceRpc>;
  /** The chat's open page, whose card a message sent from it replies to. */
  pageSession: PageSession;
  activeId: string | undefined;
  activeBotId: RefObject<string | undefined>;
  botsRef: RefObject<Bot[]>;
  bootstrapMe: Me | null | undefined;
  activeSnapshot: ThreadSnapshot | null;
  refreshBots: () => Promise<void>;
  refreshThreadRef: ThreadRefresh;
  updateSnapshot: (update: (prev: ThreadSnapshot | null) => ThreadSnapshot | null) => void;
  terminalRunReceipts: RefObject<Set<string>>;
  computerRef: RefObject<ComputerStatus | null>;
  commitComputer: (next: ComputerStatus | null) => void;
  clearReadBoundary: () => void;
  flushPendingBrowserNotifications: () => void;
}) {
  const { t, i18n } = useLingui();
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  usePendingAttachmentPreviewCleanup(pendingAttachments);
  const [replyTarget, setReplyTarget] = useState<ThreadMessage | null>(null);
  const [replyQuote, setReplyQuote] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [pendingSends, setPendingSends] = useState<PendingSend[]>([]);
  const activeThreadKey = activeId;
  const activeMessages = activeSnapshot?.messages;
  // A send stays shown until the chat holds its stored message, whichever update brings it;
  // a seq that lands after its message arrived is checked against the messages already here.
  useEffect(() => {
    if (activeMessages)
      setPendingSends((current) => withoutDeliveredSends(current, activeMessages, activeThreadKey));
  }, [activeMessages, activeThreadKey, pendingSends]);
  // The open chat's transcript with its unconfirmed text sends shown last, or null with none.
  const meId = bootstrapMe?.userId;
  const pendingTranscript = useMemo(() => {
    if (!pendingSends.length || !activeSnapshot) return null;
    const { messages, threadId } = activeSnapshot;
    const shown = withPendingSends(messages, pendingSends, activeThreadKey, threadId, meId);
    return shown === messages ? null : foldPeerReplies(shown, { includePeerReceipts: true });
  }, [activeSnapshot, activeThreadKey, meId, pendingSends]);
  const [sentCount, setSentCount] = useState(0);
  useEffect(() => {
    setComposerUnsavedWork({ sending, attachments: pendingAttachments.length > 0 });
    return () => setComposerUnsavedWork({ sending: false, attachments: false });
  }, [sending, pendingAttachments.length]);
  const sendingRef = useRef(false);
  const [sendFailure, setSendFailure] = useState<{
    message: string;
    imageConfirmation: boolean;
    retryable?: boolean;
  } | null>(null);
  // Counts real composer edits so a late rejection cannot confirm a newer draft.
  const draftEdits = useRef(0);
  const clearImageConfirmation = useCallback(() => {
    draftEdits.current += 1;
    setSendFailure((current) =>
      current?.imageConfirmation || current?.retryable ? null : current,
    );
  }, []);
  const imageConfirmation = sendFailure?.imageConfirmation === true;
  const sendError = sendFailure?.message ?? null;
  const setSendError = useCallback((message: string | null) => {
    setSendFailure(message === null ? null : { message, imageConfirmation: false });
  }, []);
  const uploadedSendArtifacts = useRef(new Map<string, WeakMap<File, string>>());
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dismissedRunErrorIds, setDismissedRunErrorIds] =
    useState<ReadonlySet<string>>(readSeenRunErrorIds);

  const activePendingAttachments = useMemo(
    () => attachmentsForThread(pendingAttachments, activeId),
    [activeId, pendingAttachments],
  );
  // Keep the armed reply even when its parent leaves the loaded page: the
  // server resolves a paged-out target and degrades a deleted one to a plain
  // reply instead of failing the send.
  const activeReplyTarget = replyTarget;
  const activeReplyQuote = replyTarget ? replyQuote : null;
  // The armed reply as one value: a newer pick of the same message with a
  // different excerpt is still a newer pick.
  const armedReply = useRef({ target: activeReplyTarget, quote: activeReplyQuote });
  armedReply.current = { target: activeReplyTarget, quote: activeReplyQuote };
  const clearReply = useCallback(() => {
    setReplyTarget(null);
    setReplyQuote(null);
  }, []);
  /** Clears the reply a send carried; one picked while it was in flight stays armed. */
  const clearSentReply = useCallback((sent: ThreadMessage | null, sentQuote: string | null) => {
    if (armedReply.current.target === sent && armedReply.current.quote === sentQuote) {
      setReplyTarget(null);
      setReplyQuote(null);
    }
  }, []);
  const runError = threadRunError(activeSnapshot, dismissedRunErrorIds);
  const displayedRunError = !sendError ? runError : null;
  const displayedRunErrorId = displayedRunError ? (activeSnapshot?.run?.id ?? null) : null;
  const runRetryable =
    Boolean(displayedRunErrorId) && canRetryRun(activeSnapshot?.run, bootstrapMe?.userId);
  const displayedRunErrorIdRef = useRef(displayedRunErrorId);
  displayedRunErrorIdRef.current = displayedRunErrorId;
  const isActiveTarget = (target: RetryTarget) => activeBotId.current === target.botId;
  const queries = useSpaceQueries();
  const retrySave = useSave({
    save: (target: RetryTarget, client) => client.threads.retry(target),
    stale: (target) => [queries.threads.get.queryKey({ input: { botId: target.botId } })],
    onSaved: (_, target) => {
      // Hide the old failure while the live retry signal refreshes the thread.
      setDismissedRunErrorIds((current) => new Set(current).add(target.runId));
    },
    onFailed: (error, target) => {
      if (isActiveTarget(target) && displayedRunErrorIdRef.current === target.runId) {
        setSendError(errorText(error, t`Could not try again`));
      }
    },
  });
  const handleRunErrorPresented = useCallback((runId: string) => {
    rememberSeenRunErrorId(runId);
  }, []);

  // Switching chats keeps other chats' pending attachments with their previews;
  // only the open chat's files are shown and sent (activePendingAttachments).
  useEffect(() => {
    clearReply();
    setAttachmentNotice(null);
    setSendError(null);
  }, [activeId, clearReply]);

  const answerMessage = useCallback(
    async (
      message: ThreadMessage,
      text: string,
      fields?: LoginFieldInput[],
      dismiss?: boolean,
      remember?: false,
    ) => {
      const botId = activeBotId.current;
      if (!botId) return;
      clearReadBoundary();
      await rpc.threads.answer({
        botId,
        runId: message.runId ?? "",
        messageId: message.id,
        answer: text,
        ...(fields ? { fields } : {}),
        ...(remember === false ? { remember } : {}),
        ...(dismiss ? { dismiss: true as const } : {}),
      });
      // The answer is saved; live events can reconcile a failed refresh.
      try {
        if (activeBotId.current === botId) await refreshThreadRef.current(botId);
      } catch {}
    },
    [],
  );
  const reactToMessage = useCallback(
    async (message: ThreadMessage, reaction: MessageReaction) => {
      const botId = activeBotId.current;
      if (!botId) return;
      try {
        const result = await rpc.threads.react({
          botId,
          messageId: message.id,
          reaction,
          clientNonce: newClientId(),
        });
        if (result.runIds?.length) {
          // The reaction is saved; a failed refresh is caught up by live events.
          try {
            if (activeBotId.current === botId) await refreshThreadRef.current(botId);
          } catch {}
        }
      } catch (error) {
        if (activeBotId.current !== botId) return;
        setSendError(errorText(error, t`Could not update reaction`));
      }
    },
    [t],
  );
  const onAttachmentPick = useCallback(
    (files: FileList | readonly File[] | null) => {
      const threadKey = activeBotId.current;
      if (!threadKey || !files?.length) return false;
      const ATTACHMENT_MAX_COUNT = attachmentMaxCount(bootstrapMe);
      const existing = attachmentsForThread(pendingAttachments, threadKey);
      const next: PendingAttachment[] = [];
      const skipped: string[] = [];
      for (const file of Array.from(files)) {
        if (existing.length + next.length >= ATTACHMENT_MAX_COUNT) {
          skipped.push(t`${file.name} (max ${ATTACHMENT_MAX_COUNT} attachments)`);
          continue;
        }
        // Raster photos get a chance to shrink before server-side size validation.
        if (file.size > attachmentMaxBytes(bootstrapMe) && !canPrepareImage(file)) {
          skipped.push(
            t`${file.name} (over ${attachmentSizeLabel(attachmentMaxBytes(bootstrapMe))})`,
          );
          continue;
        }
        const mimeType = inferAttachmentMimeType(file.name, file.type);
        if (!mimeType) {
          skipped.push(file.name);
          continue;
        }
        next.push({
          // A client id, not file metadata: two picks of equal metadata are separate attachments.
          id: newClientId(),
          threadKey,
          file,
          // Only types a browser shows inline get a preview; a HEIC photo would be a broken image.
          previewUrl: isAttachmentImageMimeType(mimeType) ? URL.createObjectURL(file) : undefined,
        });
      }
      if (next.length) setPendingAttachments((current) => [...current, ...next]);
      setAttachmentNotice(skipped.length ? t`Skipped ${skipped.join(", ")}` : null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return next.length > 0;
    },
    [pendingAttachments, bootstrapMe, t],
  );
  useEffect(() => {
    if (!pendingAttachments.length) uploadedSendArtifacts.current.clear();
  }, [pendingAttachments]);
  const removeAttachment = useCallback((attachment: PendingAttachment) => {
    revokePendingAttachmentPreviews([attachment]);
    setPendingAttachments((current) => current.filter((item) => item.id !== attachment.id));
  }, []);
  const sendMessage = useCallback(
    async (
      draft: string,
      mentions: ComposerMention[],
      clientNonce: string,
      imageHandling?: "file",
    ) => {
      const botTarget = activeBotId.current;
      if (!botTarget || sending) return false;
      const editsAtSend = draftEdits.current;
      // The reply this send carries, read from the ref so a callback that outlived
      // a re-pick of the same message still carries the armed one; a reply picked
      // after this point is for the next message.
      const { target: replyAtSend, quote: replyQuoteAtSend } = armedReply.current;
      const attachments = attachmentsForThread(pendingAttachments, botTarget);
      const plan = resolveComposerSendPlan({
        text: draft,
        mentions,
        hasAttachments: attachments.length > 0,
      });
      if (plan.isNoOp) return false;
      if (plan.shouldSend && botsRef.current.find((bot) => bot.id === botTarget)?.notifyOnFinish) {
        const permissionRequest = requestBrowserNotificationPermission();
        if (permissionRequest) void permissionRequest.then(flushPendingBrowserNotifications);
      }
      // The open page rides only on text this chat sends, never on a routine-only send.
      const fromPage = plan.shouldSend
        ? pageSession.send(plan.trimmed, activeSnapshot?.messages ?? [], replyAtSend?.id)
        : { text: plan.trimmed, replyToMessageId: undefined };
      const trimmed = fromPage.text.trim();
      const replyToMessageId = fromPage.replyToMessageId;
      sendingRef.current = true;
      setSending(true);
      setSendError(null);
      clearReadBoundary();
      setSentCount((count) => count + 1);
      // Plain text shows in the chat at once; the stored message replaces it when it arrives.
      if (plan.shouldSend && attachments.length === 0 && trimmed && messageTextFits(trimmed)) {
        const send = {
          threadKey: botTarget,
          clientNonce,
          text: trimmed,
          afterSeq: newestMessageSeq(activeSnapshot?.messages ?? []),
          replyToMessageId: replyToMessageId ?? replyAtSend?.id,
          replyQuote: replyToMessageId ? undefined : (replyQuoteAtSend ?? undefined),
        };
        setPendingSends((current) => [
          ...current.filter((pending) => pending.clientNonce !== clientNonce),
          send,
        ]);
      }
      // Without a seq the stored message cannot be told apart, so the refresh shows it instead.
      const settlePendingSend = (acceptedSeq?: number) =>
        setPendingSends((current) =>
          acceptedSeq === undefined
            ? current.filter((pending) => pending.clientNonce !== clientNonce)
            : current.map((pending) =>
                pending.clientNonce === clientNonce ? { ...pending, acceptedSeq } : pending,
              ),
        );
      // Keep the draft cleared once the submission is confirmed accepted.
      let accepted = false;
      try {
        if (!plan.shouldSend) {
          if (plan.shouldRunRoutines) {
            await rpc.threads.sendWithRoutines({
              botId: botTarget,
              clientNonce,
              routineIds: plan.routineIds,
            });
            accepted = true;
          }
          clearSentReply(replyAtSend, replyQuoteAtSend);
          revokePendingAttachmentPreviews(attachments);
          setPendingAttachments((current) =>
            current.filter((attachment) => !attachments.includes(attachment)),
          );
          setAttachmentNotice(null);
          // The routine is saved; live events reconcile a failed refresh.
          if (activeBotId.current === botTarget) {
            void refreshThreadRef.current(botTarget).catch(() => undefined);
          }
          return true;
        }
        if (!messageTextFits(trimmed)) {
          const limit = new Intl.NumberFormat(i18n.locale).format(THREAD_MESSAGE_TEXT_MAX_LENGTH);
          throw new Error(t`Messages can be up to ${limit} characters.`);
        }
        const artifactIds: string[] = [];
        const uploaded =
          uploadedSendArtifacts.current.get(clientNonce) ?? new WeakMap<File, string>();
        uploadedSendArtifacts.current.set(clientNonce, uploaded);
        for (const pending of attachments) {
          const existing = uploaded.get(pending.file);
          if (existing) {
            artifactIds.push(existing);
            continue;
          }
          const mimeType = inferAttachmentMimeType(pending.file.name, pending.file.type);
          if (!mimeType) {
            throw new Error(t`Unsupported file type: ${pending.file.name}`);
          }
          const file = await prepareImage(pending.file);
          const contentBase64 = await readFileAsBase64(file);
          // Stable per pending attachment, so a retry under a new send nonce
          // (an edited draft) gets back the artifact this upload already made.
          const artifact = await rpc.artifacts.create({
            botId: botTarget,
            name: pending.file.name,
            mimeType,
            contentBase64,
            clientNonce: `attachment:${botTarget}:${pending.id}`,
          });
          uploaded.set(pending.file, artifact.id);
          artifactIds.push(artifact.id);
        }
        const payload = {
          botId: botTarget,
          clientNonce,
          imageHandling: imageHandling ?? "confirm",
          text: trimmed || undefined,
          mentions: plan.mentionPayload.length ? plan.mentionPayload : undefined,
          artifactIds: artifactIds.length ? artifactIds : undefined,
          replyToMessageId: replyToMessageId ?? replyAtSend?.id,
          replyQuote: replyToMessageId ? undefined : (replyQuoteAtSend ?? undefined),
          fromPage: replyToMessageId ? true : undefined,
        } as const;
        // The routines run in the same server operation as the message: both or neither.
        const sent = plan.shouldRunRoutines
          ? (await rpc.threads.sendWithRoutines({ ...payload, routineIds: plan.routineIds })).send
          : await rpc.threads.send(payload);
        accepted = true;
        settlePendingSend(sent?.seq);
        if (sent && activeBotId.current === botTarget) {
          updateSnapshot((current) =>
            applyThreadSendReceipt(
              current,
              {
                botId: botTarget,
                runId: sent.runId,
                taskId: sent.taskId,
              },
              terminalRunReceipts.current,
            ),
          );
        }
        uploadedSendArtifacts.current.delete(clientNonce);
        clearSentReply(replyAtSend, replyQuoteAtSend);
        revokePendingAttachmentPreviews(attachments);
        // Keep files picked while this send was in flight.
        setPendingAttachments((current) =>
          current.filter((attachment) => !attachments.includes(attachment)),
        );
        void refreshBots().catch(() => undefined);
        if (activeBotId.current === botTarget) setAttachmentNotice(null);
        void refreshThreadRef.current(botTarget).catch(() => undefined);
        return true;
      } catch (error) {
        settlePendingSend();
        const isConfirmation = isImageInputConfirmation(error);
        // Offer the file resend only for the unchanged draft this send carried.
        const confirmation = isConfirmation && draftEdits.current === editsAtSend;
        const offline = !accepted && isNetworkFailure(error);
        const failure = {
          retryable: offline && editsAtSend === draftEdits.current,
          message: offline
            ? t`The message was not sent. Check your connection.`
            : errorText(error, t`Failed to send message`),
          imageConfirmation: confirmation,
        };
        if (activeBotId.current === botTarget) setSendFailure(failure);
        return isConfirmation ? false : accepted;
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
    },
    [
      activeSnapshot?.messages,
      pageSession,
      clearSentReply,
      flushPendingBrowserNotifications,
      pendingAttachments,
      sending,
      t,
      i18n.locale,
    ],
  );
  const stopRun = useCallback(async () => {
    if (sending) return;
    sendingRef.current = true;
    setSending(true);
    try {
      const botTarget = activeBotId.current;
      if (!botTarget) return;
      setSendError(null);
      try {
        await rpc.threads.stop({ botId: botTarget });
      } catch (error) {
        if (activeBotId.current === botTarget) {
          setSendError(errorText(error, t`Failed to stop`));
        }
        return;
      }
      // Clear local run/busy immediately rather than waiting for run.cancelled so a
      // superseded in-flight refresh (older cursor) cannot leave Stop enabled / Take control
      // blocked while the API is already idle.
      if (activeBotId.current === botTarget) {
        updateSnapshot((prev) =>
          !prev || (prev.botId !== botTarget && prev.botId) ? prev : clearActiveThreadRuns(prev),
        );
        const currentComputer = computerRef.current;
        if (currentComputer?.busyBotName) {
          commitComputer({ ...currentComputer, busyBotName: null });
        }
      }
      await refreshThreadRef.current(botTarget).catch(() => undefined);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }, [sending, t]);

  function dismissComposerError() {
    // The strip shows one message at a time, so only dismiss the run failure when it is the
    // one on screen; otherwise a live run would be silenced before it has even failed.
    const failedRunId = displayedRunErrorId;
    setSendError(null);
    if (failedRunId) {
      rememberSeenRunErrorId(failedRunId);
      setDismissedRunErrorIds((current) => new Set(current).add(failedRunId));
    }
  }

  function retryRun() {
    const runId = displayedRunErrorId;
    const botId = activeBotId.current;
    if (!runId || sendingRef.current || !botId) return;
    retrySave.run({ botId, runId });
  }

  return {
    activePendingAttachments,
    attachmentNotice,
    fileInputRef,
    onAttachmentPick,
    removeAttachment,
    replyTarget: activeReplyTarget,
    replyQuote: activeReplyQuote,
    setReplyTarget,
    setReplyQuote,
    clearReply,
    sending,
    pendingSends,
    sentCount,
    /** Laid over the transcript's own props: scroll on send, and the sends not stored yet. */
    transcriptProps: {
      followRequest: sentCount,
      ...(pendingTranscript ? { transcript: pendingTranscript } : {}),
    },
    sendMessage,
    stopRun,
    answerMessage,
    reactToMessage,
    sendError,
    canResend: sendFailure?.retryable === true,
    setSendError,
    imageConfirmation,
    clearImageConfirmation,
    dismissedRunErrorIds,
    displayedRunError,
    displayedRunErrorId,
    handleRunErrorPresented,
    dismissComposerError,
    retryRun: runRetryable && !retrySave.pending && !sending ? retryRun : undefined,
  };
}
