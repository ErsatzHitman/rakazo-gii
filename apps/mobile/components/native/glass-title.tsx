import { fallbackHeaderOptions } from "./sheet-header";

/** The stack's default header: glass back circle and a centred title (`glass-title.ios` on iOS). */
export function floatingHeaderOptions() {
  return fallbackHeaderOptions();
}

export function glassHeaderOptions(title: string) {
  return { title };
}
