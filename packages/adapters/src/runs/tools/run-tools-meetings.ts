import { redactConnectorPayload } from "../../integrations/connector-safety.js";
import {
  isPersonalMeetingSpace,
  listChatTranscripts,
  readChatMeeting,
} from "../../meetings/meeting-chat.js";
import { TRANSCRIPT_RESULT_OMITTED } from "../../meetings/meeting-chat.prompt.js";
import {
  meetingTranscriptArgs,
  READ_MEETING_TRANSCRIPT,
} from "../../meetings/meeting-chat.tool-definition.js";
import {
  readPersonalMeeting,
  searchPersonalMeetings,
} from "../../meetings/meeting-chat-personal.js";
import { isSubagentToolExecution } from "../lifecycle/run-effects.js";
import type { ToolHandler } from "./run-tool-gate.js";

export const meetingTranscript: ToolHandler = async (ctx, call) => {
  const { prisma, userDevices } = ctx.deps;
  const { spaceId, userId, botId } = ctx.run;
  const scope = { spaceId, userId, botId };
  const input = meetingTranscriptArgs.safeParse(call.args);
  if (
    !input.success ||
    !ctx.source.meetingChat ||
    !ctx.tools.offered.some(({ name }) => name === READ_MEETING_TRANSCRIPT) ||
    (await ctx.trust.receivedOutsideMessage())
  ) {
    return call.finish({ error: "A meeting in this bot’s chat is required." });
  }
  const { query, meeting_id, offset, before } = input.data;
  const personal =
    ctx.source.meetingChat === "personal" &&
    !isSubagentToolExecution(call.executionId) &&
    (await isPersonalMeetingSpace(prisma, scope));
  const vault = { prisma, scope, gateway: userDevices, signal: ctx.context.signal };
  let result: unknown;
  if (query) {
    if (personal) result = await searchPersonalMeetings(vault, query, meeting_id, before);
  } else if (!meeting_id) {
    result = await listChatTranscripts(prisma, scope, before, personal ? userId : undefined);
  } else {
    result = await readChatMeeting(prisma, scope, meeting_id, offset);
    if (!result && personal) result = await readPersonalMeeting(vault, meeting_id, offset);
  }
  if (
    !result ||
    (personal &&
      (!(await isPersonalMeetingSpace(prisma, scope)) ||
        (await ctx.trust.receivedOutsideMessage())))
  ) {
    return call.finish({ error: "The meeting transcript is unavailable." });
  }
  // An explicit approval can give even a read-only tool an effect. Never replay its evidence.
  if (call.applied) {
    const omitted = { notice: TRANSCRIPT_RESULT_OMITTED };
    const settled = await call.finish(omitted);
    if (settled !== omitted) return settled;
  }
  return redactConnectorPayload(result, ctx.secrets);
};
