import { ClientError } from "@rakazo/core";

/** A chat is kept whole: nothing clears it, so the log stays something every turn can rely on. */
export class HistoryIsPermanentError extends ClientError {
  constructor() {
    super("FORBIDDEN", "Chat history is permanent and cannot be cleared.", "history_is_permanent");
    this.name = "HistoryIsPermanentError";
  }
}
