import { contrastRatio, hexToOklch, oklchToHex } from "@rakazo/ui-tokens/color";

const accent = "#006BA1";
const teal = "#0C343A";
const sand = "#F7F6F0";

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
  const primaryForeground = dark ? "#0A2C30" : "#FFFFFF";
  const foreground = dark ? "#EAF6F0" : teal;
  const background = dark ? teal : "#F7F9F9";
  const card = dark ? "#0F3E44" : "#FFFEFA";
  const popover = dark ? "#134349" : "#FFFEFC";
  const border = dark ? "#29545A" : "#DFDFD7";
  const mutedForeground = dark ? "#B3C9C6" : "#495B5B";
  const link = mix(primary, foreground, dark ? 0.58 : 0.88);
  const citeBg = mix(primary, card, dark ? 0.16 : 0.11);
  const secondary = dark ? "#214D52" : "#E8EAE6";
  return {
    background,
    foreground,
    card,
    cardForeground: foreground,
    dialog: dark ? "#0D383E" : "#FBFAF6",
    popover,
    popoverForeground: foreground,
    glassFill: dark ? "#18464C" : "#FFFEFC",
    glassStroke: dark ? "#366268" : "#D4DDD7",
    accentSeed,
    primary,
    primaryForeground,
    primaryHover: mix(primary, foreground, 0.86),
    primaryDisabled: mix(primary, card, 0.26),
    secondary,
    secondaryForeground: foreground,
    chatUser: dark ? "#1A494F" : "#EBEDE8",
    chatUserForeground: foreground,
    muted: dark ? "#0A2F34" : "#EDEDE7",
    mutedForeground,
    faintForeground: dark ? "#A0B6B4" : "#586768",
    accent: dark ? "#204B50" : "#E8ECE9",
    accentForeground: foreground,
    destructive: dark ? "#FFAAA3" : "#AC343B",
    destructiveFill: dark ? "#B53743" : "#B22E3D",
    destructiveForeground: "#FFFFFF",
    border,
    input: dark ? "#71999B" : "#748381",
    ring: primary,
    sidebar: dark ? "#0A2C30" : "#EBF1EE",
    sidebarForeground: foreground,
    sidebarBorder: dark ? "#21464C" : "#D9E3DE",
    sidebarAccent: dark ? "#18464B" : "#E4EEEA",
    sidebarAccentForeground: foreground,
    link,
    success: dark ? "#56D298" : "#00795A",
    warning: dark ? "#F4CB83" : "#855008",
    statusWorking: mutedForeground,
    unread: foreground,
    workingDot: mutedForeground,
    overlay: dark ? "#031F24AD" : "#092E355C",
    scrollbar: dark ? "#416970" : "#BAC8C5",
    scrollbarHover: dark ? "#779A9D" : "#8A9D9C",
    approvalBg: mix(primary, card, dark ? 0.1 : 0.055),
    approvalEdge: mix(primary, card, dark ? 0.57 : 0.46),
    citeFg: link,
    citeBg,
    citeBgHover: mix(primary, card, 0.2),
    surfaceHeader: dark ? "#0E3B40" : "#F3F3ED",
    controlEdge: dark ? "#709397" : "#B6C1BE",
    dangerBg: dark ? "#523839" : "#FDEBEB",
    dangerEdge: dark ? "#92575B" : "#EDC6C7",
    successBg: dark ? "#124D47" : "#E3F5EC",
    warningBg: dark ? "#49412D" : "#FCF1D8",
    composer: dark ? sand : teal,
    composerForeground: dark ? teal : sand,
    composerMuted: dark ? "#55696A" : "#BBCFCB",
    composerHover: dark ? "#E2E6DF" : "#245056",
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
