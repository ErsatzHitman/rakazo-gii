import type { ReactNode } from "react";
import { createContext } from "react";

/**
 * What the composer shows inside its card, above the text: the reply being written and the draft's
 * attachments. The dock that holds the composer provides it.
 */
export const ComposerAccessory = createContext<ReactNode>(null);
