export type MessageArrival = {
  threadId: string | undefined;
  through: number;
  entering: number | null;
};

/** A thread opens on existing history. Only a subsequent, higher message sequence can enter. */
export function observeLatestMessage(
  previous: MessageArrival | null,
  threadId: string | undefined,
  sequence: number,
  live: boolean,
): MessageArrival {
  if (!previous || previous.threadId !== threadId) {
    return { threadId, through: sequence, entering: null };
  }
  if (sequence > previous.through) {
    return { threadId, through: sequence, entering: live ? sequence : null };
  }
  if (!live && previous.entering !== null) return { ...previous, entering: null };
  return previous;
}
