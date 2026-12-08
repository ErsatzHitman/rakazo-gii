import type { AdapterContext } from "@rakazo/adapter-kit";
import { MAX_ENTRIES_PER_RECORD } from "../office-notes/office-notes-store.js";
import type { RecordMailTasksInput } from "../tools/builtin-mail-tasks.tool-definition.js";
import type { NoteEntry } from "../tools/builtin-office.tool-definition.js";
import type {
  MailForCheck,
  MailTaskChecker,
  MailTaskCheckResult,
  MailTaskKind,
} from "./mail-task-check.js";
import { checkMailTasks } from "./mail-task-check.js";
import type { ClaimedTask, MailTaskVerdict } from "./mail-task-cross-check.js";
import { crossCheckMail, settles } from "./mail-task-cross-check.js";
import {
  MAIL_TASKS_LOOK_AGAIN,
  MAIL_TASKS_NOT_RECORDED,
  MAIL_TASKS_OLDER_MAIL,
  MAIL_TASKS_UNCHECKED,
  MAIL_TASKS_UNKNOWN_MESSAGE,
  MAIL_TASKS_UNRESOLVED,
} from "./mail-task-record.prompt.js";

/** One inbox message as this round reads it. `id` is its handle. */
export type RoundMessage = MailForCheck & { sender: string; thread?: string };

export type RoundEntry =
  | {
      id: string;
      verdict: MailTaskVerdict;
      recorded: number;
      /** Tasks the notes store refused, so they are not on the task list. */
      notRecorded?: number;
      expected?: number;
      expectedAtLeast?: true;
      missingKinds?: MailTaskKind[];
    }
  | { id: string; refused: string };

export type RoundResult = { ok: true; messages: RoundEntry[]; note?: string };

function commitment(message: RoundMessage, task: ClaimedTask): NoteEntry {
  const what =
    task.time && !task.what.includes(task.time) ? `${task.what} at ${task.time}` : task.what;
  return {
    kind: "commitment",
    owes: "owner",
    to: message.sender,
    what,
    status: "open",
    ...(task.due ? { due: task.due } : {}),
    ...(message.thread ? { thread: message.thread } : {}),
  };
}

/**
 * One call of record_mail_tasks. The text checked is `inbox`, read by the system, never text the
 * model passes. A first call judges every message (one the model left out claims no tasks); a call
 * with messages marked `recheck` judges only those. A message settles when the independent check
 * agrees, finds the model found more, or cannot judge it; a message where the check expects more is
 * held until the model has looked again, and what is still short after that is recorded and flagged.
 */
export async function recordMailTaskRound(input: {
  inbox: readonly RoundMessage[];
  claims: RecordMailTasksInput["messages"];
  checker: MailTaskChecker | undefined;
  context: AdapterContext;
  /** Whether mail in the window was left out of the inbox, so it was never checked. */
  olderMail?: boolean;
  /** Writes the entries and says, for each, whether the notes now hold it. */
  record: (entries: NoteEntry[]) => Promise<boolean[]>;
}): Promise<RoundResult> {
  const { inbox, claims, checker, context } = input;
  const byId = new Map(inbox.map((message) => [message.id, message]));
  const claimed = new Map(claims.map((claim) => [claim.id, claim]));
  const refused: RoundEntry[] = [...claimed.keys()]
    .filter((id) => !byId.has(id))
    .map((id) => ({ id, refused: MAIL_TASKS_UNKNOWN_MESSAGE }));
  const rechecked = inbox.filter((message) => claimed.get(message.id)?.recheck);
  const judged = rechecked.length ? rechecked : inbox;

  const checks = checker
    ? await checkMailTasks(checker, judged, context)
    : new Map<string, MailTaskCheckResult>();
  const entries: Array<{ message: number; entry: NoteEntry }> = [];
  const messages: RoundEntry[] = judged.map((message, index) => {
    const claim = claimed.get(message.id);
    const check = checks.get(message.id) ?? { status: "unchecked", reason: "not_configured" };
    const { verdict, expected, missingKinds } = crossCheckMail(claim, check);
    const tasks = settles(verdict) ? (claim?.tasks ?? []) : [];
    entries.push(...tasks.map((task) => ({ message: index, entry: commitment(message, task) })));
    return {
      id: message.id,
      verdict,
      recorded: tasks.length,
      ...(verdict === "missing" || verdict === "unresolved"
        ? {
            ...(expected ? { expected: expected.tasks } : {}),
            ...(expected?.atLeast ? { expectedAtLeast: true as const } : {}),
            ...(missingKinds.length ? { missingKinds } : {}),
          }
        : {}),
    };
  });
  for (let start = 0; start < entries.length; start += MAX_ENTRIES_PER_RECORD) {
    const batch = entries.slice(start, start + MAX_ENTRIES_PER_RECORD);
    const kept = await input.record(batch.map(({ entry }) => entry));
    for (const [position, { message }] of batch.entries()) {
      const result = messages[message];
      if (kept[position] || !result || !("verdict" in result)) continue;
      result.recorded -= 1;
      result.notRecorded = (result.notRecorded ?? 0) + 1;
    }
  }

  const verdicts = new Set(
    messages.flatMap((entry) => ("verdict" in entry ? [entry.verdict] : [])),
  );
  const note = [
    verdicts.has("missing") ? MAIL_TASKS_LOOK_AGAIN : undefined,
    verdicts.has("unresolved") ? MAIL_TASKS_UNRESOLVED : undefined,
    // Without a checker no second check was promised, so only a configured one is missed.
    checker && verdicts.has("unchecked") ? MAIL_TASKS_UNCHECKED : undefined,
    messages.some((entry) => "notRecorded" in entry) ? MAIL_TASKS_NOT_RECORDED : undefined,
    input.olderMail ? MAIL_TASKS_OLDER_MAIL : undefined,
  ]
    .filter(Boolean)
    .join(" ");
  return { ok: true, messages: [...messages, ...refused], ...(note ? { note } : {}) };
}
