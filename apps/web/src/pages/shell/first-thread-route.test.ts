import { expect, it } from "vitest";
import { firstThreadRoute } from "./use-shell-navigation";

it("lands on the Chief of Staff, the Space's only assistant", () => {
  expect(firstThreadRoute([{ id: "chief" }])).toBe("/app/chief");
  expect(firstThreadRoute([])).toBe("/app");
});
