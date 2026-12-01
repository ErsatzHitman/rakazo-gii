import type { Deferred } from "@rakazo/core/test-async";
import { deferred } from "@rakazo/core/test-async";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("expo-notifications", () => ({
  DEFAULT_ACTION_IDENTIFIER: "expo.modules.notifications.actions.DEFAULT",
  addNotificationResponseReceivedListener: vi.fn(),
  clearLastNotificationResponse: vi.fn(),
  getLastNotificationResponse: vi.fn(),
  useLastNotificationResponse: vi.fn(),
}));
vi.mock("expo-router", () => ({
  router: { dismissTo: vi.fn() },
}));
vi.mock("../api/session", () => ({
  currentSessionGeneration: vi.fn(() => 1),
  snapshotSessionToken: vi.fn(),
}));
vi.mock("../settings/settings-sheet", () => ({ closeSettingsSheet: vi.fn() }));

import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { currentSessionGeneration, snapshotSessionToken } from "../api/session";
import { closeSettingsSheet } from "../settings/settings-sheet";
import { openNotificationResponse } from "./open-notification";

type SessionSnapshot = Awaited<ReturnType<typeof snapshotSessionToken>>;
const signedIn = { ok: true, value: "token" } as const;
const signedOut = { ok: true, value: "" } as const;
const DEFAULT_ACTION = "expo.modules.notifications.actions.DEFAULT";

function tap(
  id: string,
  data: Record<string, unknown> = { botId: "bot-1", threadId: "thread-1" },
  date?: number,
) {
  return {
    actionIdentifier: DEFAULT_ACTION,
    notification: {
      ...(date === undefined ? {} : { date }),
      request: { identifier: id, content: { data } },
    },
  } as Notifications.NotificationResponse;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(currentSessionGeneration).mockReturnValue(1);
});

describe("opening a notification tap", () => {
  it("closes settings and opens the conversation in the Space and thread the tap names", async () => {
    vi.mocked(snapshotSessionToken).mockResolvedValue(signedIn);
    const response = tap("tap-with-space", {
      botId: "bot-1",
      threadId: "thread-1",
      spaceId: "space-2",
    });
    await expect(openNotificationResponse(response)).resolves.toBe(true);
    expect(closeSettingsSheet).toHaveBeenCalledOnce();
    expect(router.dismissTo).toHaveBeenCalledExactlyOnceWith({
      pathname: "/",
      params: { threadId: "thread-1", spaceId: "space-2" },
    });
  });

  it("opens a signed-in tap once when the cold start and the listener both see it", async () => {
    let release!: Deferred<SessionSnapshot>;
    vi.mocked(snapshotSessionToken).mockImplementation(() => {
      release = deferred<SessionSnapshot>();
      return release.promise;
    });
    const response = tap("tap-signed-in");
    const first = openNotificationResponse(response);
    const second = openNotificationResponse(response);
    release.resolve(signedIn);
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(false);
    expect(router.dismissTo).toHaveBeenCalledExactlyOnceWith({
      pathname: "/",
      params: { threadId: "thread-1" },
    });
    expect(Notifications.clearLastNotificationResponse).not.toHaveBeenCalled();
  });

  it("drops a signed-out tap so a later cold start cannot replay it", async () => {
    vi.mocked(snapshotSessionToken).mockResolvedValue(signedOut);
    const response = tap("tap-signed-out", {
      botId: "bot-1",
      threadId: "thread-1",
      spaceId: "space-2",
    });
    vi.mocked(Notifications.getLastNotificationResponse).mockReturnValue(response);
    await expect(openNotificationResponse(response)).resolves.toBe(false);
    expect(router.dismissTo).not.toHaveBeenCalled();
    expect(Notifications.clearLastNotificationResponse).toHaveBeenCalledTimes(1);

    vi.mocked(snapshotSessionToken).mockResolvedValue(signedIn);
    await expect(openNotificationResponse(response)).resolves.toBe(true);
    expect(router.dismissTo).toHaveBeenCalledTimes(1);
  });

  it.each(["original delivery is last", "newer delivery is last", "session read rejects"])(
    "drops a tap spanning a session change when the %s",
    async (scenario) => {
      const token = deferred<SessionSnapshot>();
      vi.mocked(snapshotSessionToken).mockReturnValueOnce(token.promise);
      const id = `tap-session-change-${scenario}`;
      const older = tap(id, { botId: "bot-1", deliveryId: "old" });
      const newer = tap(id, { botId: "bot-2", deliveryId: "new" });
      vi.mocked(Notifications.getLastNotificationResponse).mockReturnValue(older);
      const pending = openNotificationResponse(older);

      vi.mocked(currentSessionGeneration).mockReturnValue(2);
      const hasNewerDelivery = scenario === "newer delivery is last";
      if (hasNewerDelivery)
        vi.mocked(Notifications.getLastNotificationResponse).mockReturnValue(newer);
      if (scenario === "session read rejects") token.reject(new Error("locked"));
      else token.resolve(signedIn);
      await expect(pending).resolves.toBe(false);
      expect(Notifications.clearLastNotificationResponse).toHaveBeenCalledTimes(
        hasNewerDelivery ? 0 : 1,
      );
      expect(router.dismissTo).not.toHaveBeenCalled();

      vi.mocked(snapshotSessionToken).mockResolvedValue({ ok: true, value: "new-session" });
      await expect(openNotificationResponse(older)).resolves.toBe(false);
      await expect(openNotificationResponse(newer)).resolves.toBe(true);
      expect(router.dismissTo).toHaveBeenCalledTimes(1);
    },
  );

  const legacyDate = 1_700_000_000.25;
  it.each([
    { label: "later legacy delivery", data: {}, date: legacyDate + 0.25 },
    { label: "modern delivery", data: { deliveryId: String(legacyDate) }, date: legacyDate },
  ])(
    "keeps a $label tappable when the prior legacy tap spans a session change",
    async ({ data, date }) => {
      const id = `thread-reused-${date}`;
      const target = { botId: "bot-1", threadId: id };
      const older = tap(id, target, legacyDate);
      const newer = tap(id, { ...target, ...data }, date);
      const token = deferred<SessionSnapshot>();
      vi.mocked(snapshotSessionToken).mockReturnValueOnce(token.promise);
      const pending = openNotificationResponse(older);
      vi.mocked(currentSessionGeneration).mockReturnValue(2);
      vi.mocked(Notifications.getLastNotificationResponse).mockReturnValue(newer);
      token.resolve({ ok: true, value: "old-session" });

      await expect(pending).resolves.toBe(false);
      await expect(openNotificationResponse(tap(id, target, legacyDate))).resolves.toBe(false);
      expect(Notifications.clearLastNotificationResponse).not.toHaveBeenCalled();
      expect(router.dismissTo).not.toHaveBeenCalled();

      vi.mocked(snapshotSessionToken).mockResolvedValue({ ok: true, value: "new-session" });
      await expect(openNotificationResponse(newer)).resolves.toBe(true);
      expect(router.dismissTo).toHaveBeenCalledExactlyOnceWith({
        pathname: "/",
        params: { threadId: id },
      });
      expect(Notifications.clearLastNotificationResponse).toHaveBeenCalledTimes(1);
      await expect(openNotificationResponse(newer)).resolves.toBe(false);
    },
  );

  it.each([
    ["missing and zero dates", undefined, 0],
    ["negative and infinite dates", -1, Number.POSITIVE_INFINITY],
    ["equal positive dates", 42, 42],
  ] as const)("suppresses an interrupted legacy delivery with %s", async (label, first, next) => {
    const id = `ambiguous-${label}`;
    const token = deferred<SessionSnapshot>();
    vi.mocked(snapshotSessionToken).mockReturnValueOnce(token.promise);
    const pending = openNotificationResponse(tap(id, undefined, first));
    vi.mocked(currentSessionGeneration).mockReturnValue(2);
    const repeated = tap(id, undefined, next);
    vi.mocked(Notifications.getLastNotificationResponse).mockReturnValue(repeated);
    token.resolve({ ok: true, value: "old-session" });

    await expect(pending).resolves.toBe(false);
    await expect(openNotificationResponse(repeated)).resolves.toBe(false);
    expect(snapshotSessionToken).toHaveBeenCalledTimes(1);
    expect(router.dismissTo).not.toHaveBeenCalled();
  });

  it("leaves the last response in place when the tap cannot be opened", async () => {
    vi.mocked(snapshotSessionToken).mockResolvedValue(signedOut);
    await expect(openNotificationResponse(null)).resolves.toBe(false);
    await expect(openNotificationResponse(tap("tap-empty", { kind: "completion" }))).resolves.toBe(
      false,
    );
    expect(Notifications.clearLastNotificationResponse).not.toHaveBeenCalled();
  });

  it.each(["unreadable store", "rejected read"])(
    "retains the current session's tap for a retry after a %s",
    async (scenario) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const response = tap(`tap-${scenario}`);
      vi.mocked(Notifications.getLastNotificationResponse).mockReturnValue(response);
      if (scenario === "unreadable store") {
        vi.mocked(snapshotSessionToken).mockResolvedValueOnce({ ok: false });
      } else {
        vi.mocked(snapshotSessionToken).mockRejectedValueOnce(
          new Error("synthetic-private-detail"),
        );
      }

      await expect(openNotificationResponse(response)).resolves.toBe(false);
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        scenario === "unreadable store"
          ? "Could not read the session for a notification tap"
          : "The session read unexpectedly failed for a notification tap",
      );
      expect(router.dismissTo).not.toHaveBeenCalled();
      expect(Notifications.clearLastNotificationResponse).not.toHaveBeenCalled();

      vi.mocked(snapshotSessionToken).mockResolvedValueOnce(signedIn);
      await expect(openNotificationResponse(response)).resolves.toBe(true);
      expect(router.dismissTo).toHaveBeenCalledTimes(1);
      expect(Notifications.clearLastNotificationResponse).toHaveBeenCalledTimes(1);
    },
  );

  it("discards a tap that became retryable before the session changed", async () => {
    vi.spyOn(console, "warn").mockImplementationOnce(() => {});
    const response = tap("tap-retry-after-session-change");
    vi.mocked(Notifications.getLastNotificationResponse).mockReturnValue(response);
    vi.mocked(snapshotSessionToken).mockResolvedValueOnce({ ok: false });

    await expect(openNotificationResponse(response)).resolves.toBe(false);
    expect(Notifications.clearLastNotificationResponse).not.toHaveBeenCalled();

    vi.mocked(currentSessionGeneration).mockReturnValue(2);
    vi.mocked(snapshotSessionToken).mockResolvedValue(signedIn);
    await expect(openNotificationResponse(response)).resolves.toBe(false);
    expect(snapshotSessionToken).toHaveBeenCalledTimes(1);
    expect(router.dismissTo).not.toHaveBeenCalled();
    expect(Notifications.clearLastNotificationResponse).toHaveBeenCalledTimes(1);
  });

  it("leaves a newer last response in place when an older signed-out tap is rejected", async () => {
    let release!: Deferred<SessionSnapshot>;
    vi.mocked(snapshotSessionToken).mockImplementation(() => {
      release = deferred<SessionSnapshot>();
      return release.promise;
    });
    const older = tap("tap-older");
    const newer = tap("tap-newer", { botId: "bot-2", threadId: "thread-2" });
    vi.mocked(Notifications.getLastNotificationResponse).mockReturnValue(older);
    const pending = openNotificationResponse(older);
    vi.mocked(Notifications.getLastNotificationResponse).mockReturnValue(newer);
    release.resolve(signedOut);
    await expect(pending).resolves.toBe(false);
    expect(Notifications.clearLastNotificationResponse).not.toHaveBeenCalled();
    expect(router.dismissTo).not.toHaveBeenCalled();

    vi.mocked(snapshotSessionToken).mockResolvedValue(signedIn);
    await expect(openNotificationResponse(newer)).resolves.toBe(true);
    expect(router.dismissTo).toHaveBeenCalledExactlyOnceWith({
      pathname: "/",
      params: { threadId: "thread-2" },
    });
  });

  it("treats two deliveries that share a request identifier as different taps", async () => {
    const releases: Array<(session: SessionSnapshot) => void> = [];
    vi.mocked(snapshotSessionToken).mockImplementation(
      () =>
        new Promise((resolve) => {
          releases.push(resolve);
        }),
    );
    const shared = { botId: "bot-1", threadId: "thread-1" };
    const older = tap("thread-shared-out", { ...shared, deliveryId: "delivery-out-1" });
    const newer = tap("thread-shared-out", { ...shared, deliveryId: "delivery-out-2" });
    vi.mocked(Notifications.getLastNotificationResponse).mockReturnValue(older);
    const pendingOlder = openNotificationResponse(older);
    vi.mocked(Notifications.getLastNotificationResponse).mockReturnValue(newer);
    const pendingNewer = openNotificationResponse(newer);

    releases[0]?.(signedOut);
    await expect(pendingOlder).resolves.toBe(false);
    expect(Notifications.clearLastNotificationResponse).not.toHaveBeenCalled();
    expect(router.dismissTo).not.toHaveBeenCalled();

    releases[1]?.(signedIn);
    await expect(pendingNewer).resolves.toBe(true);
    expect(router.dismissTo).toHaveBeenCalledTimes(1);
    expect(Notifications.clearLastNotificationResponse).toHaveBeenCalledTimes(1);
  });

  it("opens both signed-in deliveries that share a request identifier", async () => {
    const releases: Array<(session: SessionSnapshot) => void> = [];
    vi.mocked(snapshotSessionToken).mockImplementation(
      () =>
        new Promise((resolve) => {
          releases.push(resolve);
        }),
    );
    const shared = { botId: "bot-1", threadId: "thread-1" };
    const first = tap("thread-shared-in", { ...shared, deliveryId: "delivery-in-1" });
    const second = tap("thread-shared-in", { ...shared, deliveryId: "delivery-in-2" });
    vi.mocked(Notifications.getLastNotificationResponse).mockReturnValue(second);
    const pendingFirst = openNotificationResponse(first);
    const pendingSecond = openNotificationResponse(second);
    releases[0]?.(signedIn);
    releases[1]?.(signedIn);
    await expect(pendingFirst).resolves.toBe(true);
    await expect(pendingSecond).resolves.toBe(true);
    expect(router.dismissTo).toHaveBeenCalledTimes(2);
    expect(Notifications.clearLastNotificationResponse).toHaveBeenCalledTimes(1);
  });

  it("opens one shared-identifier delivery only once", async () => {
    vi.mocked(snapshotSessionToken).mockResolvedValue(signedIn);
    const data = { botId: "bot-1", threadId: "thread-1", deliveryId: "delivery-once" };
    await expect(openNotificationResponse(tap("thread-shared-once", data, 10))).resolves.toBe(true);
    await expect(openNotificationResponse(tap("thread-shared-once", data, 11))).resolves.toBe(
      false,
    );
    expect(router.dismissTo).toHaveBeenCalledTimes(1);
  });
});
