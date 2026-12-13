import { BOT_MCP_CONSENT_PATH, COMPUTER_SIGN_IN_CALLBACK_PATH } from "@rakazo/contracts";
import { isBotChatRouteId } from "@rakazo/core";

export const MCP_OAUTH_CALLBACK_PATH = "/mcp/oauth/callback";
export const SLACK_INSTALL_CALLBACK_PATH = "/messaging/slack/callback";

// The shared Pages list or a single Page review.
const PAGE_REVIEW_PATH = /^\/review(?:\/[A-Za-z0-9_-]{1,200})?\/?$/;

// A page open on its own, as a browser installs it, in the Space it belongs to.
/** A Space id as a page app's address carries it. */
export const PAGE_APP_SPACE_ID = /^[A-Za-z0-9_-]{1,200}$/;
const PAGE_APP_PATH = /^\/page\/[A-Za-z0-9_-]{1,200}(?:\?space=[A-Za-z0-9_-]{1,200})?$/;

// A Space invite link or an organization invitation's Join page.
const INVITE_PATH = /^\/(?:invite|join)\/[A-Za-z0-9_-]{1,200}$/;

const WORKSPACE_DETAIL = /^\/app\/(?:artifacts|x)\/[A-Za-z0-9_-]{1,200}$/;
const CHAT_TARGET =
  /^\?(?:(?:m|routine|specialist|page|mcp)=[A-Za-z0-9_-]{1,200}|settings=[a-z]+(?:&space=[A-Za-z0-9_-]{1,200})?|skills|integrations|mcp|messaging|meeting-calendar=1)$/;

function isWorkspaceDestination(next: string) {
  if (next === "/app/board?view=table" || WORKSPACE_DETAIL.test(next)) return true;
  const query = next.indexOf("?");
  const path = query < 0 ? next : next.slice(0, query);
  if (query >= 0 && !CHAT_TARGET.test(next.slice(query))) return false;
  if (path === "/app") return query >= 0;
  return path.startsWith("/app/") && isBotChatRouteId(path.slice("/app/".length));
}

function isMcpConsentDestination(next: string) {
  return next.startsWith(`${BOT_MCP_CONSENT_PATH}?`);
}

/** The page sign-in or sign-up may return to; anything else is ignored, so `next` can't redirect off the app. */
export function signInNext(next: string | null): string | null {
  if (!next) return null;
  // A connector sign-in started on another device lands here signed out; finish it after sign-in.
  if (
    next === "/integrations/setup" ||
    next === "/admin" ||
    next === "/admin/plugins" ||
    // The model-connection email opens the connect step.
    next === "/onboarding/model" ||
    // The agent-import email opens the import.
    next === "/app?import" ||
    isMcpConsentDestination(next) ||
    next.startsWith(`${MCP_OAUTH_CALLBACK_PATH}?`) ||
    next.startsWith(`${SLACK_INSTALL_CALLBACK_PATH}?`) ||
    next.startsWith(`${COMPUTER_SIGN_IN_CALLBACK_PATH}?`) ||
    INVITE_PATH.test(next) ||
    isWorkspaceDestination(next) ||
    PAGE_REVIEW_PATH.test(next) ||
    PAGE_APP_PATH.test(next)
  ) {
    return next;
  }
  return null;
}

/** Where a new account starts. */
export function newAccountDestination(next: string | null): string {
  if (next && (INVITE_PATH.test(next) || isMcpConsentDestination(next))) return next;
  return "/onboarding";
}
