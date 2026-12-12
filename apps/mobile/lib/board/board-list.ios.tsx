import { Button, HStack, Image, Menu, Section, Text, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  accessibilityHint,
  contentShape,
  disabled,
  font,
  foregroundStyle,
  frame,
  listRowBackground,
  listRowSeparator,
  listRowSpacing,
  monospacedDigit,
  multilineTextAlignment,
  padding,
  refreshable,
  scrollContentBackground,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import { useLingui } from "@lingui/react/macro";
import { TICKET_STATUSES } from "@rakazo/contracts";
import { useEffect } from "react";
import { AccessibilityInfo } from "react-native";
import { NativeInsetList, useInsetListEdges } from "../../components/native/native-inset-list";
import { useFloatingHeaderInset } from "../layout/floating-header";
import { native, useMobileTokens } from "../native/native";
import { boardRefreshFailure, TICKET_STATUS_SYMBOLS, ticketStatusLabel } from "./board";
import type { BoardListProps } from "./board-list";

/**
 * A SwiftUI inset list: a section per column with its count, each ticket spaced into its own card
 * with a pull-down menu to move it.
 */
export function BoardList({
  sections,
  error,
  refreshFailures,
  moving = false,
  onMove,
  onRefresh,
}: BoardListProps) {
  const { t } = useLingui();
  const headerInset = useFloatingHeaderInset();
  const edges = useInsetListEdges();
  const tokens = useMobileTokens();
  const lastStatus = sections.at(-1)?.status;
  // A failed refresh leaves older tickets on screen, so tell VoiceOver it failed.
  useEffect(() => {
    if (error) AccessibilityInfo.announceForAccessibility(boardRefreshFailure(error));
  }, [error, refreshFailures]);
  return (
    <NativeInsetList
      background={native.groupedPage}
      seedColor={tokens.foreground}
      modifiers={[refreshable(onRefresh), scrollContentBackground("hidden"), listRowSpacing(10)]}
    >
      {headerInset > 0 || error ? (
        <Section
          modifiers={edges.modifiers}
          header={edges.header}
          footer={
            error ? (
              <Text modifiers={[font({ textStyle: "footnote" })]}>
                {boardRefreshFailure(error)}
              </Text>
            ) : undefined
          }
        >
          {null}
        </Section>
      ) : null}
      {sections.map((section) => (
        <Section
          key={section.status}
          header={
            <HStack spacing={8}>
              <Image
                systemName={TICKET_STATUS_SYMBOLS[section.status].ios}
                color={tokens.mutedForeground}
                size={16}
                modifiers={[accessibilityHidden()]}
              />
              <Text
                modifiers={[
                  font({ textStyle: "subheadline", weight: "semibold" }),
                  foregroundStyle(tokens.foreground),
                ]}
              >
                {ticketStatusLabel(section.status)}
              </Text>
              <Text modifiers={[monospacedDigit(), foregroundStyle(tokens.mutedForeground)]}>
                {String(section.tickets.length)}
              </Text>
            </HStack>
          }
          footer={section.status === lastStatus ? edges.footer : undefined}
        >
          {section.tickets.map((ticket) => (
            <Menu
              key={ticket.id}
              modifiers={[
                disabled(moving),
                accessibilityHint(t`Move to`),
                listRowBackground(tokens.card),
                listRowSeparator("hidden"),
              ]}
              label={
                <HStack
                  spacing={12}
                  modifiers={[
                    padding({ vertical: 4 }),
                    frame({ maxWidth: Number.POSITIVE_INFINITY, alignment: "leading" }),
                    contentShape(shapes.rectangle()),
                  ]}
                >
                  <VStack
                    alignment="leading"
                    spacing={4}
                    modifiers={[
                      frame({ maxWidth: Number.POSITIVE_INFINITY, alignment: "leading" }),
                    ]}
                  >
                    <Text
                      modifiers={[
                        font({ textStyle: "body", weight: "semibold" }),
                        multilineTextAlignment("leading"),
                        foregroundStyle(
                          ticket.status === "done" || ticket.status === "closed"
                            ? tokens.mutedForeground
                            : tokens.foreground,
                        ),
                      ]}
                    >
                      {ticket.title}
                    </Text>
                    <Text
                      modifiers={[
                        font({ textStyle: "footnote" }),
                        monospacedDigit(),
                        foregroundStyle(tokens.mutedForeground),
                      ]}
                    >
                      {ticket.ref}
                    </Text>
                  </VStack>
                  <Image
                    systemName="chevron.up.chevron.down"
                    color={tokens.mutedForeground}
                    size={18}
                    modifiers={[accessibilityHidden()]}
                  />
                </HStack>
              }
            >
              <Section title={t`Move to`}>
                {TICKET_STATUSES.filter((status) => status !== ticket.status).map((status) => (
                  <Button
                    key={status}
                    label={ticketStatusLabel(status)}
                    systemImage={TICKET_STATUS_SYMBOLS[status].ios}
                    onPress={() => onMove(ticket, status)}
                  />
                ))}
              </Section>
            </Menu>
          ))}
        </Section>
      ))}
    </NativeInsetList>
  );
}
