export function floatingHeaderOptions() {
  return { headerTitleAlign: "left" as const, headerShadowVisible: false };
}

export function glassHeaderOptions(title: string) {
  return { ...floatingHeaderOptions(), title };
}
