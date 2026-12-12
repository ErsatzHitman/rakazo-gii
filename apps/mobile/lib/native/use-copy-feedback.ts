import { useTimeout } from "@rakazo/chat-ui/hooks";
import { bestEffort } from "@rakazo/logging/best-effort";
import * as Clipboard from "expo-clipboard";
import { useRef, useState } from "react";

/** Keep confirmation on the invoking row. The OS owns the clipboard overlay. */
export function useCopyFeedback() {
  const [confirmation, setConfirmation] = useState<{ key: string } | null>(null);
  const latest = useRef(0);
  useTimeout(() => setConfirmation(null), confirmation ? 1500 : null, confirmation);
  async function copy(key: string, text: string) {
    const request = ++latest.current;
    const ok = await bestEffort("copy to clipboard", Clipboard.setStringAsync(text));
    if (request === latest.current) setConfirmation(ok ? { key } : null);
  }
  return { copiedKey: confirmation?.key, copy };
}
