import type { ComponentProps } from "react";
import { SubagentCard } from "../../../components/messages/SubagentCard";
import { useSpecialistPanel } from "./specialist-panel-context";

/** A helper's card in the chat, which opens its specialist panel once the specialist is known. */
export function SubagentBlock({
  messageId,
  ...card
}: ComponentProps<typeof SubagentCard> & {
  /** The saved message holding the card; a live card inside a turn has no specialist. */
  messageId: string;
}) {
  const panel = useSpecialistPanel();
  const runId = panel?.runIdForCard(messageId);
  return <SubagentCard {...card} onOpen={panel && runId ? () => panel.open(runId) : undefined} />;
}
