import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { useEffect } from "react";
import { currentSessionGeneration, snapshotSessionToken } from "../api/session";
import { closeSettingsSheet } from "../settings/settings-sheet";
import type { NotificationRoute } from "./notification-open";
import { notificationResponseRoute } from "./notification-open";

// A retryable response keeps the session generation from its first attempt.
const responseStates = new Map<string, number | "claimed">();

/** Opens the conversation, closing settings and anything above it, in the Space the tap names. */
function openNotificationThread(target: NotificationRoute) {
  closeSettingsSheet();
  router.dismissTo(target);
}

/** Expo's request identifier is the scheduled request. These pushes use the
 * thread id for that value, so a later delivery of the same thread shares it.
 * Legacy pushes without a delivery id can still be distinguished by their Expo delivery date. */
function occurrenceKey(response: Notifications.NotificationResponse): string | null {
  const identifier = response.notification.request.identifier;
  if (!identifier) return null;
  const data = response.notification.request.content.data;
  const deliveryId =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>).deliveryId
      : undefined;
  const occurrence = typeof deliveryId === "string" ? deliveryId.trim() : "";
  if (occurrence) return JSON.stringify([identifier, "deliveryId", occurrence]);
  const { date } = response.notification;
  if (Number.isFinite(date) && date > 0) return JSON.stringify([identifier, "date", date]);
  return JSON.stringify([identifier]);
}

function clearNotificationResponseIfCurrent(key: string): void {
  const last = Notifications.getLastNotificationResponse();
  if (last && key === occurrenceKey(last)) Notifications.clearLastNotificationResponse();
}

export async function openNotificationResponse(
  response: Notifications.NotificationResponse | null | undefined,
): Promise<boolean> {
  if (!response) return false;
  const key = occurrenceKey(response);
  if (!key) return false;
  const previous = responseStates.get(key);
  if (previous === "claimed") return false;
  const target = notificationResponseRoute(response, Notifications.DEFAULT_ACTION_IDENTIFIER);
  if (!target) return false;
  // Claim before the session read so a cold-start hook and the tap listener
  // cannot both open the same response.
  const currentGeneration = currentSessionGeneration();
  const generation = previous ?? currentGeneration;
  responseStates.set(key, "claimed");
  try {
    const session =
      generation === currentGeneration
        ? await snapshotSessionToken().catch(() => "rejected" as const)
        : null;
    if (session === null || generation !== currentSessionGeneration()) {
      // Consume this delivery so a second callback cannot open it in the replacement session.
      clearNotificationResponseIfCurrent(key);
      return false;
    }
    if (session === "rejected") {
      console.warn("The session read unexpectedly failed for a notification tap");
      responseStates.set(key, generation);
      return false;
    }
    if (!session.ok || !session.value) {
      // Only a confirmed sign-out clears the tap. An unreadable session can retry.
      if (session.ok) {
        clearNotificationResponseIfCurrent(key);
        responseStates.delete(key);
      } else {
        console.warn("Could not read the session for a notification tap");
        responseStates.set(key, generation);
      }
      return false;
    }
    openNotificationThread(target);
    clearNotificationResponseIfCurrent(key);
    return true;
  } catch {
    if (generation === currentSessionGeneration()) responseStates.set(key, generation);
    return false;
  }
}

/** Opens the thread for a notification tap, including the tap that cold-started the app. */
export function useNotificationResponses(enabled: boolean): void {
  const lastResponse = Notifications.useLastNotificationResponse();

  useEffect(() => {
    if (!enabled) return;
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      void openNotificationResponse(response);
    });
    return () => subscription.remove();
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !lastResponse) return;
    void openNotificationResponse(lastResponse);
  }, [enabled, lastResponse]);
}
