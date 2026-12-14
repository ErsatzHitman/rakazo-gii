import { ClientError, deadlineSignal } from "@rakazo/core";
import type { UserDeviceGateway } from "../computers/host/user-device-protocol.js";
import type { MeetingVaultOperation, MeetingVaultResult } from "./meeting-vault-protocol.js";
import { meetingVaultRequest, meetingVaultResult } from "./meeting-vault-protocol.js";

type Owner = { userId: string; spaceId: string; botId: string };

export async function connectedMeetingDesktop(
  gateway: UserDeviceGateway | undefined,
  userId: string,
) {
  const device = await gateway?.connected(userId);
  if (!device || device.screenOnly)
    throw new ClientError(
      "SERVICE_UNAVAILABLE",
      "Connect your desktop app to save meeting transcripts.",
    );
  return device.deviceId;
}

export async function requestMeetingVault(
  gateway: UserDeviceGateway | undefined,
  { userId, spaceId, botId }: Owner,
  deviceId: string,
  operation: MeetingVaultOperation,
  signal?: AbortSignal,
): Promise<MeetingVaultResult> {
  const request = meetingVaultRequest.safeParse({
    method: "meetingVault",
    userId,
    spaceId,
    botId,
    operation,
  });
  const unavailable = new ClientError(
    "SERVICE_UNAVAILABLE",
    "Couldn’t access the meeting on your computer.",
  );
  if (!gateway || !deviceId || !request.success) throw unavailable;
  const deadline = deadlineSignal(20_000, signal);
  let result: MeetingVaultResult | undefined;
  try {
    for await (const value of gateway.request<unknown>(userId, request.data, deadline, deviceId)) {
      const parsed = meetingVaultResult.safeParse(value);
      if (result || !parsed.success) throw unavailable;
      result = parsed.data;
    }
  } catch {
    // Device failures can contain private paths or text. Never forward them to logs or chat.
    signal?.throwIfAborted();
    throw unavailable;
  }
  if (
    result &&
    ((operation.kind === "save" && result.kind === "saved") ||
      (operation.kind === "delete" && (result.kind === "deleted" || result.kind === "missing")) ||
      (operation.kind === "read" && (result.kind === "transcript" || result.kind === "missing")) ||
      (operation.kind === "search" &&
        result.kind === "results" &&
        result.hits.length <= operation.limit &&
        result.hits.every((hit) => operation.meetingIds.includes(hit.meetingId))))
  )
    return result;
  throw unavailable;
}
