import { View } from "react-native";
import { expect, it, vi } from "vitest";
import { MenuTrigger } from "./menu-trigger.android";

vi.mock("react-native", () => ({ View: "View", Pressable: "Pressable" }));

it("puts the menu name and activation on one focusable Android button", () => {
  const open = vi.fn();
  const button = MenuTrigger({
    open,
    children: <View accessible accessibilityLabel="Attach file" accessibilityRole="button" />,
  });
  expect(button.props).toMatchObject({
    accessible: true,
    focusable: true,
    accessibilityLabel: "Attach file",
    accessibilityRole: "button",
    children: { props: { accessible: false, importantForAccessibility: "no-hide-descendants" } },
  });
  button.props.onPress();
  expect(open).toHaveBeenCalledOnce();
});

it("leaves an Android row with its own activation handler accessible", () => {
  const row = <View accessible accessibilityLabel="Options" onAccessibilityAction={vi.fn()} />;
  const button = MenuTrigger({ open: vi.fn(), children: row });
  expect(button.props.accessible).toBe(false);
  expect(button.props.children).toBe(row);
});
