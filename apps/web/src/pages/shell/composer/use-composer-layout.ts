import type { UIEvent } from "react";
import { useLayoutEffect, useRef } from "react";

function syncMirror(textarea: HTMLTextAreaElement, mirror: HTMLElement | null) {
  if (!mirror) return;
  mirror.style.direction = getComputedStyle(textarea).direction;
  mirror.style.scrollbarGutter = textarea.scrollHeight > textarea.clientHeight ? "stable" : "";
  mirror.scrollTop = textarea.scrollTop;
}

export function useComposerLayout(draft: string) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const composerActionsRef = useRef<HTMLDivElement>(null);
  const composerFieldRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    function syncHeight() {
      if (!textarea) return;
      textarea.style.overflowY = "hidden";
      textarea.style.height = "0px";
      textarea.style.height = `${textarea.scrollHeight}px`;
      textarea.style.overflowY = "";
      syncMirror(textarea, mirrorRef.current);
    }
    syncHeight();
    let lastWidth = textarea.getBoundingClientRect().width;
    const observer = new ResizeObserver(() => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      const width = textarea.getBoundingClientRect().width;
      if (width === lastWidth) return;
      lastWidth = width;
      syncHeight();
    });
    observer.observe(textarea);
    return () => observer.disconnect();
  }, [draft]);

  return {
    textareaRef,
    onTextareaScroll: (event: UIEvent<HTMLTextAreaElement>) =>
      syncMirror(event.currentTarget, mirrorRef.current),
    mirrorRef,
    composerActionsRef,
    composerFieldRef,
  };
}
