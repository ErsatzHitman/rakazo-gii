/** The one conversation, in the Space and at the thread a notification or link names. */
export type NotificationRoute = {
  pathname: "/";
  params: { threadId?: string; spaceId?: string };
};

export type ThreadSpaceRequest =
  | { action: "show" }
  | { action: "switch"; spaceId: string }
  | { action: "unavailable" };

function singleRouteParam(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || undefined;
  }
  if (Array.isArray(value) && value.length === 1) return singleRouteParam(value[0]);
  return undefined;
}

function notificationField(data: Record<string, unknown>, key: string): string | undefined {
  const direct = data[key];
  const prefixed = data[`rakazo.${key}`];
  const value = typeof direct === "string" ? direct : prefixed;
  return typeof value === "string" ? singleRouteParam(value) : undefined;
}

/**
 * Every Space has one assistant, so a payload for any bot or group opens that one conversation;
 * the Space and thread it names decide what shows.
 */
export function notificationOpenTarget(data: unknown): NotificationRoute | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  if (!notificationField(record, "botId") && !notificationField(record, "groupId")) return null;
  const threadId = notificationField(record, "threadId");
  const spaceId = notificationField(record, "spaceId");
  return {
    pathname: "/",
    params: { ...(threadId ? { threadId } : {}), ...(spaceId ? { spaceId } : {}) },
  };
}

export function notificationOpenTargetFromLink(url: string): NotificationRoute | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "rakazo:") return null;
  const screen = (parsed.hostname || parsed.pathname.replace(/^\//, "")).replace(/\/$/, "");
  const data: Record<string, string> = {};
  for (const [key, value] of parsed.searchParams) data[key] = value;
  if (screen !== "thread" && screen !== "group-thread") return null;
  return notificationOpenTarget(data);
}

/**
 * The path of the one conversation for a link to a bot's or group's thread, such as the one an
 * Android notification carries; null for any other link.
 */
export function conversationLinkPath(link: string): string | null {
  const absolute = /^[a-z][a-z\d+.-]*:\/\//i.test(link)
    ? link
    : `rakazo://${link.replace(/^\/+/, "")}`;
  const target = notificationOpenTargetFromLink(absolute);
  if (!target) return null;
  const query = new URLSearchParams(target.params).toString();
  return query ? `/?${query}` : "/";
}

export function notificationResponseRoute(
  response: {
    actionIdentifier: string;
    notification: { request: { content: { data?: unknown } } };
  },
  defaultActionIdentifier: string,
): NotificationRoute | null {
  if (response.actionIdentifier !== defaultActionIdentifier) return null;
  return notificationOpenTarget(response.notification.request.content.data);
}

export function threadSpaceRequest(
  spaceId: string | string[] | undefined,
  selectedSpaceId: string | null,
): ThreadSpaceRequest {
  if (spaceId === undefined) return { action: "show" };
  const requested = singleRouteParam(spaceId);
  if (!requested) return { action: "unavailable" };
  if (requested === selectedSpaceId) return { action: "show" };
  return { action: "switch", spaceId: requested };
}

export function threadSpaceSwitchResult(
  requestedSpaceId: string,
  switched: boolean,
  selectedSpaceId: string | null,
): "ready" | "failed" {
  return switched && selectedSpaceId === requestedSpaceId ? "ready" : "failed";
}

export type ThreadRouteFocus = {
  focused: boolean;
  appliedFocus: boolean;
  activeSpaceId: string | null;
  liveSpaceId: string | null;
  switchFailed: boolean;
};

/** When a covered thread route is shown again, follow the space selected now. */
export function threadRouteSpaceOnFocus(input: ThreadRouteFocus): ThreadRouteFocus {
  if (input.focused === input.appliedFocus) return input;
  if (!input.focused) return { ...input, appliedFocus: false };
  return {
    focused: true,
    appliedFocus: true,
    activeSpaceId: input.liveSpaceId,
    liveSpaceId: input.liveSpaceId,
    switchFailed: false,
  };
}
