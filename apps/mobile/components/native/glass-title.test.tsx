import { expect, it, vi } from "vitest";
import { glassHeaderOptions } from "./glass-title";
import { glassHeaderOptions as iosHeaderOptions } from "./glass-title.ios";

const platform = vi.hoisted(() => ({ OS: "ios", Version: 26 }));
vi.mock("react-native", () => ({ Platform: platform }));

it("lets the native header lay out its title with the platform navigation controls", () => {
  const title = "Chat settings";
  expect(glassHeaderOptions(title)).toMatchObject({ title, headerTitleAlign: "left" });
  expect(iosHeaderOptions(title)).toMatchObject({ title, headerTransparent: true });
  platform.Version = 18;
  try {
    expect(iosHeaderOptions(title)).toEqual({ title });
  } finally {
    platform.Version = 26;
  }
});
