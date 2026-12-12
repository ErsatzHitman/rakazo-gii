import type { MenuAction } from "@expo/ui/community/menu";
import type { ComponentProps } from "react";
import type { MessageMenuSymbol } from "../../lib/messages/message-context-menu";
import type { NativeSymbol } from "../native/native-symbol";

export const messageSymbols = {
  reply: { ios: "arrowshape.turn.up.left", android: "arrow-undo-outline" },
  copy: { ios: "doc.on.doc", android: "copy-outline" },
  react: { ios: "face.smiling", android: "happy-outline" },
  quote: { ios: "text.quote", android: "chatbox-ellipses-outline" },
  speak: { ios: "speaker.wave.2", android: "volume-high-outline" },
  select: { ios: "character.cursor.ibeam", android: "text-outline" },
  selectMessages: { ios: "checkmark.circle", android: "checkmark-circle-outline" },
  unread: { ios: "message.badge", android: "mail-unread-outline" },
} as const satisfies Record<
  MessageMenuSymbol,
  {
    ios: Extract<NonNullable<MenuAction["image"]>, string>;
    android: ComponentProps<typeof NativeSymbol>["android"];
  }
>;
