export function menuChoice(selected: boolean) {
  return selected
    ? ({ image: "checkmark.circle", state: "on" } as const)
    : ({ image: "circle", state: "off" } as const);
}
