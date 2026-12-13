import { contrastRatio, hexToOklch, oklchToHex } from "@rakazo/ui-tokens/color";

const accent = "#006BA1";
const ink = "#1C1C1C";
const paper = "#F5F5F5";

function mix(a: string, b: string, ratio: number) {
  const [l, c, h] = hexToOklch(a);
  const [l2, c2, h2] = hexToOklch(b);
  const x = ratio * c * Math.cos(h) + (1 - ratio) * c2 * Math.cos(h2);
  const y = ratio * c * Math.sin(h) + (1 - ratio) * c2 * Math.sin(h2);
  return oklchToHex(l * ratio + l2 * (1 - ratio), Math.hypot(x, y), Math.atan2(y, x));
}

export function atlasColors(mode: "light" | "dark", accentSeed = accent) {
  const dark = mode === "dark";
  const [, chroma, hue] = hexToOklch(accentSeed);
  const primary = dark ? oklchToHex(0.692, chroma * 1.2, hue - 0.055) : accentSeed;
  const primaryForeground = dark ? "#121212" : "#FFFFFF";
  const foreground = dark ? paper : ink;
  const background = dark ? "#0A0A0A" : "#FFFFFF";
  const card = dark ? "#232323" : "#F2F2F2";
  const popover = dark ? card : "#FFFFFF";
  const border = dark ? "#F5F5F51A" : "#1C1C1C1F";
  const mutedForeground = dark ? "#B8B8B8" : "#505050";
  const link = mix(primary, foreground, dark ? 0.58 : 0.88);
  const citeBg = mix(primary, card, dark ? 0.16 : 0.11);
  const secondary = dark ? "#F5F5F514" : "#1C1C1C0F";
  return {
    background,
    foreground,
    card,
    cardForeground: foreground,
    dialog: dark ? "#161616" : "#FFFFFF",
    popover,
    popoverForeground: foreground,
    glassFill: dark ? "#2C2C2E" : "#FFFFFF",
    glassStroke: dark ? "#FCFCFC26" : "#14141416",
    accentSeed,
    primary,
    primaryForeground,
    primaryHover: mix(primary, foreground, 0.86),
    primaryDisabled: mix(primary, card, 0.26),
    secondary,
    secondaryForeground: foreground,
    chatUser: dark ? "#3E3E3E" : ink,
    chatUserForeground: dark ? foreground : "#FFFFFF",
    muted: card,
    mutedForeground,
    faintForeground: dark ? "#9C9C9C" : "#656565",
    accent: dark ? "#F5F5F51A" : secondary,
    accentForeground: foreground,
    destructive: dark ? "#FFAAA3" : "#AC343B",
    destructiveFill: dark ? "#B53743" : "#B22E3D",
    destructiveForeground: "#FFFFFF",
    border,
    input: dark ? "#929292" : "#777777",
    ring: primary,
    sidebar: dark ? background : paper,
    sidebarForeground: foreground,
    sidebarBorder: dark ? "#F5F5F50F" : border,
    sidebarAccent: dark ? secondary : "#1C1C1C14",
    sidebarAccentForeground: foreground,
    link,
    success: dark ? "#56D298" : "#00795A",
    warning: dark ? "#F4CB83" : "#855008",
    statusWorking: mutedForeground,
    unread: foreground,
    workingDot: mutedForeground,
    overlay: dark ? "#000000B2" : "#00000080",
    scrollbar: dark ? "#F5F5F538" : "#1C1C1C3D",
    scrollbarHover: dark ? "#F5F5F580" : "#1C1C1C85",
    approvalBg: mix(primary, card, dark ? 0.1 : 0.055),
    approvalEdge: mix(primary, card, dark ? 0.57 : 0.46),
    citeFg: link,
    citeBg,
    citeBgHover: mix(primary, card, 0.2),
    surfaceHeader: dark ? "#1C1C1C" : paper,
    controlEdge: dark ? "#888888" : "#808080",
    dangerBg: dark ? "#523839" : "#FDEBEB",
    dangerEdge: dark ? "#92575B" : "#EDC6C7",
    successBg: dark ? "#124D47" : "#E3F5EC",
    warningBg: dark ? "#49412D" : "#FCF1D8",
    composer: foreground,
    composerForeground: dark ? ink : paper,
    composerMuted: dark ? "#606060" : "#BEBEBE",
    composerHover: dark ? "#E3E3E3" : "#383838",
    mark: foreground,
  };
}

/** Check the gamut-clipped, composited colours the clients will actually draw. */
export function validateAccent(seed: string): boolean {
  if (!/^#[0-9a-f]{6}$/i.test(seed)) return false;
  return (["light", "dark"] as const).every((mode) => {
    const p = atlasColors(mode, seed);
    const surfaces = [p.background, p.card, p.popover, p.approvalBg, p.sidebar];
    return (
      [p.primary, p.primaryHover].every(
        (fill) =>
          contrastRatio(p.primaryForeground, fill) >= 4.5 &&
          surfaces.every((bg) => contrastRatio(fill, bg) >= 3),
      ) &&
      surfaces.every((bg) => contrastRatio(p.link, bg) >= 4.5 && contrastRatio(p.ring, bg) >= 3) &&
      [p.citeBg, p.citeBgHover].every((bg) => contrastRatio(p.citeFg, bg) >= 4.5)
    );
  });
}
