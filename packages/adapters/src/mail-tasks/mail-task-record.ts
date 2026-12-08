import type { AdapterContext } from "@rakazo/adapter-kit";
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
      expected?: number;
      expectedAtLeast?: true;
      missingKinds?: MailTaskKind[];
    }
  | { id: string; refused: string };

export type RoundResult = { ok: true; messages: RoundEntry[]; note?: string };

/** Entries one store call takes; a round with more tasks records them in several calls. */
export const RECORD_BATCH = 12;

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
  record: (entries: NoteEntry[]) => Promise<void>;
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
  const entries: NoteEntry[] = [];
  const messages: RoundEntry[] = judged.map((message) => {
    const claim = claimed.get(message.id);
    const check = checks.get(message.id) ?? { status: "unchecked", reason: "not_configured" };
    const { verdict, expected, missingKinds } = crossCheckMail(claim, check);
    const tasks = settles(verdict) ? (claim?.tasks ?? []) : [];
    entries.push(...tasks.map((task) => commitment(message, task)));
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
  for (let start = 0; start < entries.length; start += RECORD_BATCH)
    await input.record(entries.slice(start, start + RECORD_BATCH));

  const verdicts = new Set(
    messages.flatMap((entry) => ("verdict" in entry ? [entry.verdict] : [])),
  );
  const note = [
    verdicts.has("missing") ? MAIL_TASKS_LOOK_AGAIN : undefined,
    verdicts.has("unresolved") ? MAIL_TASKS_UNRESOLVED : undefined,
  ]
    .filter(Boolean)
    .join(" ");
  return { ok: true, messages: [...messages, ...refused], ...(note ? { note } : {}) };
}
