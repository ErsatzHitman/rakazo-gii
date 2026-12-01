/** What the zoom and date tools tell the model when a call cannot be answered. */
export const ZOOM_NO_LOG = "This chat has no log to read.";

export const ZOOM_NEEDS_ONE_TARGET =
  "Give either id and n to open a line of the view, or agent to read a specialist's chat.";

export const ZOOM_BAD_LINE = (id: number, n: number) =>
  `${id}+${n} is not a line: n must be a power of 2 and id a multiple of n.`;

export const ZOOM_PAST_THE_END = (id: number, n: number, messages: number) =>
  n === 1
    ? `There is no message ${id}: the chat has messages 0 to ${messages - 1}.`
    : `The line ${id}+${n} reaches past the last message (${messages - 1}). Lines of the view are always whole.`;

export const ZOOM_PAGE_PAST_THE_END = (page: number, pages: number) =>
  `There is no page ${page}: it has ${pages} page${pages === 1 ? "" : "s"}, from 0.`;

export const ZOOM_NO_SPECIALIST = (name: string) =>
  `No specialist named ${name} worked in this conversation.`;

export const DATE_NO_MESSAGE = (id: number, messages: number) =>
  `There is no message ${id}: the chat has messages 0 to ${messages - 1}.`;
