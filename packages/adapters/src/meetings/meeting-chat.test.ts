import { describe, expect, it } from "vitest";
import type { SpecialistOrigin } from "../specialists/specialist-context.js";
import { isMeetingChat, isPersonalMeetingChat } from "./meeting-chat.js";

const chat = { id: "chat", botId: "chief", groupId: null, externalConversationId: null };
const helper = { ...chat, id: "work", botId: null };
const run = {
  trigger: "helper",
  spaceId: "space",
  userId: "owner",
  botId: "chief",
  specialistProfileId: "meeting",
};
const source = {
  id: "question",
  role: "user",
  authorUserId: "owner",
  threadId: "chat",
  blocks: [],
};
const access = {
  ownerId: "owner",
  origin: null,
  nonOwnerChatRun: false,
  ownerComputerRoutine: false,
};

describe("personal meeting access", () => {
  const direct = {
    ...run,
    trigger: "user",
    clientNonce: null,
    threadId: chat.id,
    sourceMessageId: source.id,
  };
  const followUp = { ...direct, trigger: "follow_up" };

  it("requires the owner's actual app message in this bot's direct thread", () => {
    expect(isPersonalMeetingChat(direct, chat, source, "owner")).toBe(true);
    expect(isPersonalMeetingChat(direct, chat, null, "owner")).toBe(false);
    expect(isPersonalMeetingChat(direct, chat, { ...source, authorUserId: "other" }, "owner")).toBe(
      false,
    );
    expect(isPersonalMeetingChat({ ...direct, userId: "other" }, chat, source, "owner")).toBe(
      false,
    );
    expect(isPersonalMeetingChat(direct, { ...chat, groupId: "team" }, source, "owner")).toBe(
      false,
    );
    expect(
      isPersonalMeetingChat(
        direct,
        { ...chat, externalConversationId: "external" },
        source,
        "owner",
      ),
    ).toBe(false);
    expect(isPersonalMeetingChat(direct, chat, { ...source, threadId: "other" }, "owner")).toBe(
      false,
    );
    expect(
      isPersonalMeetingChat(
        direct,
        chat,
        { ...source, blocks: [{ kind: "channel_message" }] },
        "owner",
      ),
    ).toBe(false);
  });

  it("accepts a human follow-up but not a connection callback carrying the same message", () => {
    expect(isPersonalMeetingChat(followUp, chat, source, "owner")).toBe(true);
    expect(
      isPersonalMeetingChat(
        { ...followUp, clientNonce: "app-connected:card" },
        chat,
        source,
        "owner",
      ),
    ).toBe(false);
  });

  it("does not extend shared specialist privileges to personal recordings", () => {
    expect(isPersonalMeetingChat({ ...direct, trigger: "routine" }, chat, source, "owner")).toBe(
      false,
    );
    expect(isPersonalMeetingChat({ ...direct, trigger: "helper" }, chat, source, "owner")).toBe(
      false,
    );
  });
});

describe("reading shared transcripts on delegation", () => {
  const from = (overrides: Partial<SpecialistOrigin> = {}) =>
    isMeetingChat(run, helper, null, {
      ...access,
      origin: {
        ...run,
        trigger: "user",
        thread: chat,
        clientNonce: null,
        sourceMessage: source,
        ...overrides,
      },
    });

  it("uses the owner's direct request, not the helper's work thread", () => {
    expect(from()).toBe(true);
  });

  it("denies a channel message carried in the bot's chat", () => {
    expect(from({ sourceMessage: { ...source, blocks: [{ kind: "channel_message" }] } })).toBe(
      false,
    );
  });

  it("does not inherit access from a webhook", () => {
    expect(from({ trigger: "webhook", sourceMessage: null })).toBe(false);
  });

  it("does not let a group gain access through an owner routine", () => {
    expect(from({ trigger: "routine", thread: { ...chat, groupId: "team" } })).toBe(false);
  });

  it("allows an owner assignment to pass the transcript tool to the specialist", () => {
    const assignment = { ...run, trigger: "routine" };
    expect(isMeetingChat(assignment, chat, null, access)).toBe(true);
    expect(isMeetingChat({ ...assignment, specialistProfileId: null }, chat, null, access)).toBe(
      false,
    );
  });
});
