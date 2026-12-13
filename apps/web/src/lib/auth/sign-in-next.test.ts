import { expect, it } from "vitest";
import { newAccountDestination, signInNext } from "./sign-in-next.js";

it("returns to integration setup, plugin admin, MCP sign-in and invite links only", () => {
  expect(signInNext("/integrations/setup")).toBe("/integrations/setup");
  expect(signInNext("/admin/plugins")).toBe("/admin/plugins");
  expect(signInNext("/onboarding/model")).toBe("/onboarding/model");
  expect(signInNext("/onboarding/model/../../app")).toBeNull();
  expect(signInNext("/mcp/oauth/callback?code=c&state=s")).toBe(
    "/mcp/oauth/callback?code=c&state=s",
  );
  expect(signInNext("/invite/abc_DEF-123")).toBe("/invite/abc_DEF-123");
  expect(signInNext("/join/0b8f3c1e-7a2d-4e6b-9c1f-2d3e4f5a6b7c")).toBe(
    "/join/0b8f3c1e-7a2d-4e6b-9c1f-2d3e4f5a6b7c",
  );
  expect(signInNext("/join/abc/../../app")).toBeNull();
  expect(signInNext(null)).toBeNull();
  expect(signInNext("/app")).toBeNull();
  expect(signInNext("https://example.com/invite/abc")).toBeNull();
  expect(signInNext("//example.com/invite/abc")).toBeNull();
  expect(signInNext("/invite/abc/../../app")).toBeNull();
  expect(signInNext("/invite/")).toBeNull();
});

it("starts a new account in onboarding unless it came for an invitation", () => {
  expect(newAccountDestination("/invite/abc_DEF-123")).toBe("/invite/abc_DEF-123");
  expect(newAccountDestination("/join/abc_DEF-123")).toBe("/join/abc_DEF-123");
  expect(newAccountDestination("/integrations/setup")).toBe("/onboarding");
  expect(newAccountDestination(null)).toBe("/onboarding");
});

it("returns to a Page review or the shared Pages list, including a trailing slash", () => {
  for (const next of ["/review", "/review/", "/review/page-1", "/review/page-1/"])
    expect(signInNext(next)).toBe(next);
  for (const next of ["//review/page-1", "/review//", "/review/../app", "/review/%2fapp"])
    expect(signInNext(next)).toBeNull();
});

it("returns to a page open on its own, in its Space", () => {
  for (const next of ["/page/page-1", "/page/page-1?space=space_1"])
    expect(signInNext(next)).toBe(next);
  for (const next of ["/page/../app", "/page/page-1?next=//evil.test", "/page/page-1/x"])
    expect(signInNext(next)).toBeNull();
});

it("returns to a bot's chat", () => {
  expect(signInNext("/app/bot_1-A")).toBe("/app/bot_1-A");
  expect(signInNext("/app/bot/../../admin")).toBeNull();
});

it("keeps supported workspace destinations through sign-in", () => {
  for (const next of [
    "/app/board?view=table",
    "/app/artifacts/file-1",
    "/app/x/clients",
    "/app/chat_1?m=msg-1",
    "/app?settings=space&space=team-1",
  ])
    expect(signInNext(next)).toBe(next);
  for (const next of [
    "/app/artifacts/../admin",
    "/app/x/clients/other",
    "/app/chat_1?next=//example.test",
    "/app/board?view=table&other=value",
  ])
    expect(signInNext(next)).toBeNull();
});

it("returns to the admin page after sign-in", () => {
  expect(signInNext("/admin")).toBe("/admin");
});

it("ignores a retired credit code link after authentication", () => {
  const link = "/redeem/SPRING-CODE";
  expect(signInNext(link)).toBeNull();
  expect(newAccountDestination(link)).toBe("/onboarding");
});
