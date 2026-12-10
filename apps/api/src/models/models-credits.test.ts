import { expect, it } from "vitest";
import { setupModelSettings } from "./model-settings.test-support.js";

it("rejects a retired credit offering submitted by an older client", async () => {
  const { call, roles } = setupModelSettings();
  const { response } = await call("models/setRole", {
    role: "main",
    primary: { provider: "openrouter", modelId: "example-model", creditOfferingId: "retired" },
  });
  expect(response.status).toBe(400);
  expect((await response.json()).json).toMatchObject({
    code: "MODEL_CREDIT_OFFERING_UNAVAILABLE",
  });
  expect(roles()).toEqual([]);
});
