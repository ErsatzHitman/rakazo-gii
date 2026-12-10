import type { ColorTokens, ResolvedAppearance } from "./index.js";
import { darkTokens as sharedDark, lightTokens as sharedLight } from "./index.js";

export * from "./index.js";

export const darkTokens = {
  ...sharedDark,
  background: "#161715",
  dialog: "#242522",
  foreground: "#F0F0EB",
  card: "#222320",
  cardForeground: "#F0F0EB",
  popover: "#292B27",
  popoverForeground: "#F0F0EB",
  primary: "#EEEFE9",
  primaryForeground: "#222320",
  chatUser: "#333630",
  chatUserForeground: "#F0F0EB",
  muted: "#252623",
  mutedForeground: "#B4B6AE",
  faintForeground: "#94978E",
  border: "#3D3F39",
  input: "#61645D",
  unread: "#71ADF4",
} as const satisfies ColorTokens;

export const lightTokens = {
  ...sharedLight,
  background: "#F9F9F7",
  foreground: "#222320",
  card: "#EAECE6",
  cardForeground: "#222320",
  primary: "#272924",
  chatUser: "#E4E7DF",
  chatUserForeground: "#222320",
  muted: "#ECEEE8",
  mutedForeground: "#54574F",
  faintForeground: "#666A60",
  destructive: "#C4282D",
  border: "#D8DBD2",
  input: "#858980",
} as const satisfies ColorTokens;

export const tokens = darkTokens;

export function tokensForAppearance(appearance: ResolvedAppearance): ColorTokens {
  return appearance === "light" ? lightTokens : darkTokens;
}
