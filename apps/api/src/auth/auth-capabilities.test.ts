import { Hono } from "hono";
import { expect, it } from "vitest";
import { mountAuthCapabilities } from "./auth-capabilities.js";

it("tells clients when this server takes no new accounts", async () => {
  const app = new Hono();
  mountAuthCapabilities(app, {
    env: {
      webOrigin: "https://app.example.test",
      passkeyAppleAppIds: [],
      passkeyAndroidCertFingerprints: [],
    } as never,
    auth: {
      registrationOpen: () => false,
      ssoAvailability: () => undefined,
      emailCodeSignIn: false,
      passkeyRpId: null,
    } as never,
    email: undefined,
    billing: undefined,
  });
  const response = await app.request("/api/auth/capabilities");
  expect(await response.json()).toMatchObject({ registrationOpen: false });
});
