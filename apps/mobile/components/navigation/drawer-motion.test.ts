import { expect, it, vi } from "vitest";

vi.mock("react-native-reanimated", () => ({
  ReduceMotion: { Never: "never" },
  withSpring: vi.fn(),
  withTiming: vi.fn(),
}));
vi.mock("../../lib/appearance/motion", () => ({
  motion: { duration: { quick: 160 }, spring: { gentle: {} } },
}));

const { drawerWidth } = await import("./drawer-motion");

it("sizes the drawer to most of a phone window and stops at the cap", () => {
  expect(drawerWidth(393)).toBe(338);
  expect(drawerWidth(430)).toBe(360);
});
