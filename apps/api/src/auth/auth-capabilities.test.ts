import { Hono } from "hono";
import { expect, it } from "vitest";
import { mountAuthCapabilities } from "./auth-capabilities.js";

async function capabilities(registrationOpen: boolean) {
  const app = new Hono();
  mountAuthCapabilities(app, {
    env: {
      webOrigin: "https://app.example.test",
      passkeyAppleAppIds: [],
      passkeyAndroidCertFingerprints: [],
    } as never,
    auth: {
      registrationOpen: () => registrationOpen,
      ssoAvailability: () => undefined,
      emailCodeSignIn: false,
      passkeyRpId: null,
    } as never,
    email: undefined,
    billing: undefined,
  });
  return (await app.request("/api/auth/capabilities")).json();
}

it("tells clients when this server takes no new accounts", async () => {
  expect(await capabilities(false)).toMatchObject({ registrationOpen: false });
});

it("leaves an open server's registration unstated so clients keep the answer cached", async () => {
  expect(await capabilities(true)).not.toHaveProperty("registrationOpen");
});
