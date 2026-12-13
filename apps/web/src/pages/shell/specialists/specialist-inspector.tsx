import { Trans, useLingui } from "@lingui/react/macro";
import { ChatMarkdown } from "@rakazo/chat-ui/web";
import type { SpecialistDetail, ThreadMessage } from "@rakazo/contracts";
import { isSpecialistNotFound } from "@rakazo/core";
import { Button, Spinner } from "@rakazo/ui-web";
import { X } from "@rakazo/ui-web/icons";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { QueryFailure } from "../../../components/ErrorNotice";
import { followStream } from "../../../lib/query/follow-stream";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import type { RpcClient } from "../../../lib/query/rpc";
import { specialistIsActive, specialistStatusClass } from "./specialist-status";
import { useSpecialistStatusWord } from "./use-specialist-status-word";

/** The text a transcript message shows: what was said, not the steps taken to say it. */
function messageText(message: ThreadMessage): string {
  return message.blocks
    .flatMap((block) => (block.kind === "text" ? [block.text] : []))
    .join("\n\n")
    .trim();
}

/** The panel beside the chat for one specialist: its task, state, report and own conversation. */
export function SpecialistInspector({
  runId,
  rpc,
  onClose,
}: {
  runId: string;
  rpc: RpcClient;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const statusWord = useSpecialistStatusWord();
  const detail = useQuery(queries.specialists.get.queryOptions({ input: { runId } }));
  const refetch = useRef(detail.refetch);
  refetch.current = detail.refetch;
  // Each signal says the conversation changed, so the detail is read again.
  useEffect(
    () =>
      followStream(
        (signal) => rpc.specialists.subscribe({ runId }, { signal }),
        (frame) => {
          if (frame.type === "change") void refetch.current();
        },
      ),
    [rpc, runId],
  );
  const gone = isSpecialistNotFound(detail.error);
  useEffect(() => {
    if (gone) onClose();
  }, [gone]);
  const stop = useSave({
    save: (_: undefined, client) => client.specialists.stop({ runId }),
    stale: [queries.specialists.list.key(), queries.specialists.get.key()],
  });
  const specialist = gone ? undefined : detail.data;
  return (
    <div data-testid="specialist-inspector" className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-2">
        <h2 dir="auto" className="min-w-0 text-heading3 font-medium text-foreground wrap-anywhere">
          {specialist?.name ?? t`Specialist`}
        </h2>
        <Button variant="floating" size="icon" aria-label={t`Close panel`} onClick={onClose}>
          <X className="size-4.5" strokeWidth={1.75} />
        </Button>
      </div>
      {detail.isPending ? <Spinner aria-label={t`Loading specialist…`} /> : null}
      {detail.error && !gone ? (
        <QueryFailure query={detail} fallback={t`Could not load specialist.`} />
      ) : null}
      {specialist ? <SpecialistBody specialist={specialist} statusWord={statusWord} /> : null}
      {specialist && specialistIsActive(specialist.status) ? (
        <div>
          <Button
            variant="outline"
            size="sm"
            disabled={stop.pending}
            onClick={() => stop.run(undefined)}
          >
            <Trans>Stop</Trans>
          </Button>
        </div>
      ) : null}
      {specialist ? <SpecialistTranscript specialist={specialist} /> : null}
    </div>
  );
}

function SpecialistBody({
  specialist,
  statusWord,
}: {
  specialist: SpecialistDetail;
  statusWord: ReturnType<typeof useSpecialistStatusWord>;
}) {
  const active = specialistIsActive(specialist.status);
  // A run is named after its profile unless the Chief chose another name, so the line is only for that case.
  const profileLine =
    specialist.profileName && specialist.profileName !== specialist.name
      ? `${specialist.profileName} v${specialist.profileVersion}`
      : null;
  return (
    <>
      {profileLine ? (
        <p
          dir="auto"
          data-testid="specialist-profile-line"
          className="text-body-sm text-muted-foreground wrap-anywhere"
        >
          {profileLine}
        </p>
      ) : null}
      <p
        data-testid="specialist-status"
        className={`text-body font-medium ${specialistStatusClass(specialist.status)}`}
      >
        {statusWord(specialist.status)}
      </p>
      <p dir="auto" className="text-body text-muted-foreground wrap-anywhere">
        {specialist.task}
      </p>
      {active && specialist.progress ? (
        <p dir="auto" data-testid="specialist-progress" className="text-body text-status-working">
          {specialist.progress}
        </p>
      ) : null}
      {specialist.result ? (
        <div data-testid="specialist-result" className="text-body-lg text-foreground">
          <ChatMarkdown>{specialist.result}</ChatMarkdown>
        </div>
      ) : null}
    </>
  );
}

function SpecialistTranscript({ specialist }: { specialist: SpecialistDetail }) {
  const lines = (specialist.transcript ?? []).flatMap((message) => {
    const text = messageText(message);
    // The report is already shown above, so its copy in the conversation is left out.
    return text && text !== specialist.result?.trim() ? [{ message, text }] : [];
  });
  if (lines.length === 0) return null;
  return (
    <ol
      data-testid="specialist-transcript"
      className="flex flex-col gap-3 border-t border-border pt-4"
    >
      {lines.map(({ message, text }) => (
        <li
          key={message.id}
          data-role={message.role}
          className={
            message.role === "user"
              ? "text-body text-muted-foreground"
              : "text-body-lg text-foreground"
          }
        >
          <ChatMarkdown>{text}</ChatMarkdown>
        </li>
      ))}
    </ol>
  );
}
