import type { DecisionQuestion } from "@rakazo/adapter-kit";

export const MAIL_TASK_KIND_QUESTIONS = ["meeting", "deadline", "follow_up"] as const;

const SCOPE =
  "The state holds one email the owner received (from, subject, receivedAt, body). Judge only what the email asks of the owner or creates for the owner, not what it asks of others. Newsletters, receipts, notifications, automated mail and purely informational mail create nothing.";
const YES_NO = {
  yes: "Yes",
  no: "No",
};

export const MAIL_TASK_QUESTIONS: Record<
  "tasks" | (typeof MAIL_TASK_KIND_QUESTIONS)[number],
  DecisionQuestion
> = {
  tasks: {
    type: "choice",
    instructions: `${SCOPE} How many separate tasks does the owner now have because of this email? A task is one thing to attend, prepare, deliver, reply to or follow up on; a meeting, a deadline and a follow-up in one email are three tasks.`,
    criteria: {
      "0": "No task for the owner",
      "1": "One task",
      "2": "Two tasks",
      "3": "Three tasks",
      "4": "Four or more tasks",
    },
  },
  meeting: {
    type: "choice",
    instructions: `${SCOPE} Does the email set up a meeting, call or appointment at a stated or implied time that the owner is expected to attend?`,
    criteria: YES_NO,
  },
  deadline: {
    type: "choice",
    instructions: `${SCOPE} Does the email give the owner something to prepare, submit, pay or finish by a stated or implied date?`,
    criteria: YES_NO,
  },
  follow_up: {
    type: "choice",
    instructions: `${SCOPE} Does the email need a reply, a decision or a later check from the owner, or record something the owner promised to do?`,
    criteria: YES_NO,
  },
};
