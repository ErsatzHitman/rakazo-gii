import type { ColorTokens } from "@rakazo/ui-tokens";
import { typeScale } from "@rakazo/ui-tokens";
import type { TextStyle, ViewStyle } from "react-native";
import { fieldFocusRing, shape } from "../../lib/appearance/shape";

/** How far a transcript card's content sits in from its edges, in points. */
export const CARD_PADDING = 16;

/**
 * A card in the transcript (a choice, an approval, a connect, a draft, a receipt): the card fill,
 * the standard card radius, and no border, so it reads as one calm surface on the canvas. Spread it first, then
 * add the card's own width and gap.
 */
export function cardSurface(tokens: ColorTokens): ViewStyle {
  return { ...shape.card, backgroundColor: tokens.card, padding: CARD_PADDING, gap: 12 };
}

/** Only a request the viewer can answer needs the approval edge. */
export function approvalSurface(tokens: ColorTokens): ViewStyle {
  return { backgroundColor: tokens.approvalBg, borderColor: tokens.approvalEdge, borderWidth: 2 };
}

/**
 * A text field inside a card: lifted off the card on the glass fill, with no border until it has
 * focus, when it draws the ink ring. The ring's width is kept at rest so focusing never moves text.
 */
export function cardFieldStyle(tokens: ColorTokens, focused: boolean): ViewStyle & TextStyle {
  return {
    ...shape.field,
    ...typeScale.body,
    backgroundColor: tokens.glassFill,
    borderWidth: fieldFocusRing,
    borderColor: focused ? tokens.link : tokens.controlEdge,
    color: tokens.foreground,
    paddingHorizontal: 14,
    paddingVertical: 13,
  };
}
