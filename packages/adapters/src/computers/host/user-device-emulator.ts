import type { ProcessEvent } from "@rakazo/adapter-kit";
import type { MeetingTurn } from "@rakazo/contracts";
import { snippetAroundMatch } from "@rakazo/core";
import type {
  MeetingVaultRequest,
  MeetingVaultResult,
} from "../../meetings/meeting-vault-protocol.js";
import type { HostScreenObservation } from "../screens/host-screen.js";
import type { HostComputerEnvironment, HostComputerRequest } from "./host-computer-protocol.js";
import type { UserDevice, UserDeviceGateway } from "./user-device-protocol.js";

export const USER_DEVICE_EMULATOR_OUTPUT = "fixture-mac\n";

/**
 * Deterministic, offline stand-in for a connected desktop: every user has one, every command
 * prints USER_DEVICE_EMULATOR_OUTPUT, and every app shows one empty window. Records what it was
 * asked to run.
 */
export class UserDeviceEmulator implements UserDeviceGateway {
  readonly requests: Array<{ userId: string; request: HostComputerRequest }> = [];
  private readonly meetings = new Map<string, MeetingTurn[]>();

  private vault({ userId, spaceId, botId, operation }: MeetingVaultRequest): MeetingVaultResult {
    const key = (meetingId: string) => JSON.stringify([userId, spaceId, botId, meetingId]);
    switch (operation.kind) {
      case "save":
        this.meetings.set(key(operation.meetingId), structuredClone(operation.turns));
        return { kind: "saved" };
      case "delete":
        return { kind: this.meetings.delete(key(operation.meetingId)) ? "deleted" : "missing" };
      case "read": {
        const turns = this.meetings.get(key(operation.meetingId));
        return turns ? { kind: "transcript", turns: structuredClone(turns) } : { kind: "missing" };
      }
      case "search": {
        const hits: (MeetingTurn & { meetingId: string })[] = [];
        const query = operation.query.toLowerCase();
        for (const meetingId of new Set(operation.meetingIds)) {
          for (const turn of this.meetings.get(key(meetingId)) ?? []) {
            if (
              !turn.text.toLowerCase().includes(query) &&
              !turn.speaker.toLowerCase().includes(query)
            )
              continue;
            hits.push({ ...turn, meetingId, text: snippetAroundMatch(turn.text, query, 600) });
            if (hits.length >= operation.limit) return { kind: "results", hits };
          }
        }
        return { kind: "results", hits };
      }
    }
  }

  async connected(_userId: string, deviceId?: string): Promise<UserDevice | null> {
    if (deviceId !== undefined && deviceId !== "emulated-device") return null;
    return { deviceId: "emulated-device", name: "Fixture Mac", platform: "darwin" };
  }

  async list(userId: string) {
    const device = (await this.connected(userId))!;
    return [
      {
        deviceId: device.deviceId,
        name: device.name,
        platform: device.platform,
        connected: true,
        bound: true,
      },
    ];
  }

  async pairedSince(_userId: string): Promise<Date> {
    return new Date(0);
  }

  async *request<T>(
    userId: string,
    request: HostComputerRequest,
    signal: AbortSignal,
    deviceId?: string,
  ): AsyncIterable<T> {
    if (!(await this.connected(userId, deviceId))) throw new Error("Computer unavailable");
    if (request.method === "meetingVault") {
      signal.throwIfAborted();
      if (userId !== request.userId) throw new Error("Computer unavailable");
      // The test harness exposes the request log. Keep meeting content out of it.
      yield this.vault(request) as T;
      return;
    }
    this.requests.push({ userId, request });
    if (request.method === "environment") {
      const environment: HostComputerEnvironment = {
        platform: "darwin",
        home: "/Users/fixture",
        shell: "/bin/zsh",
      };
      yield environment as T;
      return;
    }
    if (request.method === "execute") {
      const events: ProcessEvent[] = [
        { type: "stdout", data: USER_DEVICE_EMULATOR_OUTPUT },
        { type: "exit", code: 0 },
      ];
      for (const event of events) yield event as T;
      return;
    }
    if (request.method === "screenObserve" || request.method === "screenAct") {
      const observation: HostScreenObservation = {
        app: request.app,
        title: "Untitled",
        tree: '- [0] AXWindow "Untitled"\n  - [1] AXTextArea',
      };
      yield (
        request.method === "screenAct"
          ? { completed: request.actions.length, observation }
          : observation
      ) as T;
      return;
    }
    yield null as T;
  }
}
