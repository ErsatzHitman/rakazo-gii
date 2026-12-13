import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { BaseColors } from "./index.js";
import {
  botColors,
  cssVariableName,
  darkTokens,
  lightTokens,
  mobileDarkOverrides,
  mobileDarkTokens,
  mobileLightOverrides,
  mobileLightTokens,
  normalizeAppearancePreference,
  persistAppearancePreference,
  renderTokensCss,
  resolveAppearance,
  resolveAppearancePreference,
  tokensForAppearance,
  UI_APPEARANCE_STORAGE_KEY,
  validateAccent,
  webDarkOverrides,
  webDarkTokens,
  webLightOverrides,
  webLightTokens,
  webTokensForAppearance,
} from "./index.js";

describe("appearance preference", () => {
  it("defaults unknown values to system", () => {
    expect(normalizeAppearancePreference(null)).toBe("system");
    expect(normalizeAppearancePreference("nope")).toBe("system");
    expect(normalizeAppearancePreference("light")).toBe("light");
  });

  it("resolves system from the platform scheme", () => {
    expect(resolveAppearance("system", "light")).toBe("light");
    expect(resolveAppearance("system", "dark")).toBe("dark");
    expect(resolveAppearance("dark", "light")).toBe("dark");
  });

  it("reads and writes storage", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };
    expect(resolveAppearancePreference({ storage })).toBe("system");
    persistAppearancePreference("light", storage);
    expect(store.get(UI_APPEARANCE_STORAGE_KEY)).toBe("light");
    expect(resolveAppearancePreference({ storage })).toBe("light");
  });

  it.each([
    ["base", darkTokens, lightTokens],
    ["mobile", mobileDarkTokens, mobileLightTokens],
  ] as const)("returns distinct light and dark %s token sets", (_name, dark, light) => {
    for (const key of Object.keys(dark) as (keyof typeof mobileDarkTokens)[]) {
      if (
        key === "accentSeed" ||
        key === "chatUserForeground" ||
        key === "destructiveForeground" ||
        key === "destructiveFill" ||
        key === "faviconPlate" ||
        key === "unread" ||
        key === "workingDot"
      )
        continue;
      expect(dark[key as keyof typeof dark], key).not.toBe(light[key as keyof typeof light]);
    }
    expect(dark.faviconPlate).toBe(light.faviconPlate);
  });

  it("gives mobile the base palettes with its own overrides", () => {
    expect(tokensForAppearance("dark")).toBe(mobileDarkTokens);
    expect(tokensForAppearance("light")).toBe(mobileLightTokens);
    for (const [base, overrides, mobile] of [
      [darkTokens, mobileDarkOverrides, mobileDarkTokens],
      [lightTokens, mobileLightOverrides, mobileLightTokens],
    ] as const) {
      for (const key of Object.keys(base) as (keyof BaseColors)[]) {
        expect(mobile[key], key).toBe(
          key in overrides ? overrides[key as keyof typeof overrides] : base[key],
        );
      }
    }
  });

  it("keeps the working dot the same green in both themes", () => {
    expect(darkTokens.workingDot).toBe(lightTokens.workingDot);
  });

  it("keeps working-state blue in its own semantic token across themes", () => {
    expect(darkTokens.statusWorking).toBeTruthy();
    expect(lightTokens.statusWorking).toBeTruthy();
    expect(darkTokens.statusWorking).toBe(darkTokens.link);
    expect(lightTokens.statusWorking).toBe(lightTokens.link);
    expect(darkTokens.statusWorking).not.toBe(darkTokens.primary);
    expect(lightTokens.statusWorking).not.toBe(lightTokens.primary);
  });

  it("keeps secondary controls distinct from primary actions", () => {
    const dark = tokensForAppearance("dark");
    const light = tokensForAppearance("light");
    expect(dark.secondary).not.toBe(dark.primary);
    expect(light.secondary).not.toBe(light.primary);
    expect(dark.secondaryForeground).not.toBe(dark.primaryForeground);
  });

  it.each([
    ["web", webLightTokens, webDarkTokens],
    ["mobile", mobileLightTokens, mobileDarkTokens],
  ] as const)("keeps the %s workspace neutral in both themes", (_, light, dark) => {
    expect(light.background).toBe("#FFFFFF");
    expect(dark.background).toBe("#0A0A0A");
    for (const palette of [dark, light]) {
      for (const role of [
        "sidebar",
        "dialog",
        "card",
        "muted",
        "popover",
        "composer",
        "chatUser",
        "foreground",
      ] as const) {
        expect(palette[role], role).toMatch(/^#([\da-f]{2})\1\1$/i);
      }
    }
  });

  it.each([
    ["base", darkTokens, lightTokens],
    ["mobile", mobileDarkTokens, mobileLightTokens],
  ] as const)(
    "separates user bubbles from bot bubbles and the sidebar from the app in the %s palettes",
    (_name, dark, light) => {
      expect(dark.chatUser).not.toBe(dark.muted);
      expect(light.chatUser).not.toBe(light.muted);
      expect(dark.sidebar).not.toBe(dark.background);
      expect(light.sidebar).not.toBe(light.background);
    },
  );

  it("tolerates a throwing localStorage getter", () => {
    const desc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("blocked");
      },
    });
    try {
      expect(resolveAppearancePreference()).toBe("system");
      persistAppearancePreference("light");
      expect(resolveAppearancePreference()).toBe("system");
    } finally {
      if (desc) Object.defineProperty(globalThis, "localStorage", desc);
      else delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  });
});

// Composite translucent foregrounds before measuring WCAG 2.x contrast.
function contrastRatio(a: string, b: string): number {
  const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const alpha = a.length === 9 ? Number.parseInt(a.slice(7, 9), 16) / 255 : 1;
  const backdrop = rgb(b);
  const foreground = rgb(a).map((c, i) => c * alpha + backdrop[i]! * (1 - alpha));
  const luminance = (channels: number[]) =>
    channels.reduce((sum, value, i) => {
      const c = value / 255;
      return (
        sum +
        [0.2126, 0.7152, 0.0722][i]! * (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      );
    }, 0);
  const la = luminance(foreground);
  const lb = luminance(backdrop);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

it.each([mobileLightTokens, mobileDarkTokens])(
  "keeps native focus visible on both the page and inverted composer",
  (palette) => {
    for (const surface of [palette.background, palette.glassFill, palette.composer]) {
      expect(contrastRatio(palette.ring, surface)).toBeGreaterThanOrEqual(3);
    }
  },
);

it.each([mobileLightTokens, mobileDarkTokens])(
  "separates mobile progress tracks from the panels holding them",
  (palette) => {
    expect(contrastRatio(palette.muted, palette.glassFill)).toBeGreaterThanOrEqual(
      contrastRatio(palette.card, palette.background),
    );
  },
);

it.each([mobileLightTokens, mobileDarkTokens])(
  "keeps small mobile captions legible on raised surfaces",
  (palette) => {
    for (const surface of [
      palette.card,
      palette.glassFill,
      palette.sidebarAccent,
      palette.chatUser,
    ]) {
      expect(contrastRatio(palette.faintForeground, surface)).toBeGreaterThanOrEqual(4.5);
    }
  },
);

describe.each([
  ["base", lightTokens],
  ["mobile", mobileLightTokens],
] as const)("%s light palette readability", (_name, light: BaseColors) => {
  it.each(["background", "card", "muted"] as const)(
    "keeps faint text readable and lighter than secondary text on %s",
    (surface) => {
      const faint = contrastRatio(light.faintForeground, light[surface]);
      const secondary = contrastRatio(light.mutedForeground, light[surface]);
      expect(faint).toBeGreaterThanOrEqual(3);
      expect(secondary - faint).toBeGreaterThanOrEqual(1);
    },
  );

  it("separates grouped cells with a distinct hairline and raised fill", () => {
    expect(light.card).not.toBe(light.background);
    expect(
      Math.max(
        contrastRatio(light.border, light.card),
        contrastRatio(light.card, light.background),
      ),
    ).toBeGreaterThanOrEqual(contrastRatio("#FFFFFF", "#F2F2F7"));
  });

  it("keeps enabled password actions readable", () => {
    expect(contrastRatio(light.primaryForeground, light.primary)).toBeGreaterThanOrEqual(4.5);
  });
});

describe.each([
  ["base", darkTokens],
  ["mobile", mobileDarkTokens],
] as const)("%s dark palette readability", (_name, dark: BaseColors) => {
  // The destructive fill follows the system palette; ordinary body text meets AA.
  it.each(["background", "card", "muted"] as const)(
    "keeps faint text readable on %s",
    (surface) => {
      expect(contrastRatio(dark.faintForeground, dark[surface])).toBeGreaterThanOrEqual(3);
    },
  );

  it.each(botColors)("keeps bot identity %s readable on dark messages", (color) => {
    for (const surface of [dark.background, dark.muted]) {
      expect(contrastRatio(color, surface)).toBeGreaterThanOrEqual(3);
    }
  });
});

describe.each([
  ["base dark", darkTokens],
  ["base light", lightTokens],
  ["mobile dark", mobileDarkTokens],
  ["mobile light", mobileLightTokens],
] as const)("%s palette contrast", (name, palette: BaseColors) => {
  // Opaque text tokens on the surfaces they are drawn on. Secondary and faint text are
  // translucent system label colours and white on the solid red fill is 3.9:1, so the
  // palette matches the iOS design there instead of 4.5:1; they are not listed.
  const pairs: [keyof BaseColors, keyof BaseColors][] = [
    ["foreground", "background"],
    ["foreground", "dialog"],
    ["cardForeground", "card"],
    ["popoverForeground", "popover"],
    ["foreground", "muted"],
    ["chatUserForeground", "chatUser"],
    ["primaryForeground", "primary"],
    ["sidebarForeground", "sidebar"],
    ["sidebarAccentForeground", "sidebarAccent"],
    ["foreground", "glassFill"],
    ["link", "background"],
    ["link", "card"],
    ["destructive", "background"],
    ["destructive", "card"],
    ["success", "background"],
    ["success", "card"],
    // Mobile's light bubble is a soft grey with ink on it, so this pair is the base palettes' own.
    ...(name.startsWith("base")
      ? ([["chatUserForeground", "unread"]] as [keyof BaseColors, keyof BaseColors][])
      : []),
  ];

  it.each(pairs)("%s on %s meets WCAG AA (4.5:1)", (text, surface) => {
    expect(contrastRatio(palette[text], palette[surface])).toBeGreaterThanOrEqual(4.5);
  });
});

describe("tokens.css", () => {
  it("derives kebab-case variable names", () => {
    expect(cssVariableName("background")).toBe("--background");
    expect(cssVariableName("mutedForeground")).toBe("--muted-foreground");
    expect(cssVariableName("sidebarAccentForeground")).toBe("--sidebar-accent-foreground");
  });

  it("is generated from the TS palette", () => {
    const onDisk = readFileSync(fileURLToPath(new URL("./tokens.css", import.meta.url)), "utf8");
    expect(onDisk).toBe(renderTokensCss());
  });

  it("scopes light and dark under data-theme", () => {
    const css = renderTokensCss();
    expect(css).toContain('[data-theme="dark"] {\n  color-scheme: dark;');
    expect(css).toContain('[data-theme="light"] {\n  color-scheme: light;');
    expect(css).toContain(`--background: ${webLightTokens.background.toLowerCase()};`);
    expect(css).toContain(`--background: ${webDarkTokens.background.toLowerCase()};`);
  });
});

describe("web palette", () => {
  it.each([
    ["dark", darkTokens, webDarkOverrides, webDarkTokens],
    ["light", lightTokens, webLightOverrides, webLightTokens],
  ] as const)(
    "differs from the %s base palette only in its overrides",
    (theme, mobile, overrides, web) => {
      expect(webTokensForAppearance(theme)).toBe(web);
      for (const key of Object.keys(mobile) as (keyof BaseColors)[]) {
        expect(web[key], key).toBe(
          key in overrides ? overrides[key as keyof typeof overrides] : mobile[key],
        );
      }
    },
  );

  it("renders tokens.css from the web palettes", () => {
    const css = renderTokensCss();
    expect(css).toContain(`--muted-foreground: ${webDarkTokens.mutedForeground.toLowerCase()};`);
    expect(css).toContain(`--muted-foreground: ${webLightTokens.mutedForeground.toLowerCase()};`);
    expect(css).not.toContain(`--muted-foreground: ${darkTokens.mutedForeground.toLowerCase()};`);
  });

  it.each([webDarkTokens, webLightTokens])(
    "gives the web primary fill hover and disabled states",
    (web) => {
      const css = renderTokensCss();
      expect(css).toContain(`--primary-hover: ${web.primaryHover.toLowerCase()};`);
      expect(css).toContain(`--primary-disabled: ${web.primaryDisabled.toLowerCase()};`);
      expect("primaryHover" in darkTokens || "primaryHover" in lightTokens).toBe(false);
    },
  );
});

describe.each([
  ["dark", webDarkTokens],
  ["light", webLightTokens],
] as const)("web %s palette contrast", (_theme, palette: BaseColors) => {
  const pairs: [keyof BaseColors, keyof BaseColors][] = [
    ["foreground", "background"],
    ["foreground", "dialog"],
    ["cardForeground", "card"],
    ["popoverForeground", "popover"],
    ["foreground", "muted"],
    ["mutedForeground", "background"],
    ["mutedForeground", "card"],
    ["chatUserForeground", "chatUser"],
    ["primaryForeground", "primary"],
    ["sidebarForeground", "sidebar"],
    ["link", "background"],
    ["link", "card"],
    ["destructive", "background"],
    ["destructive", "card"],
    ["success", "background"],
    ["warning", "background"],
    ["success", "card"],
    ["warning", "card"],
    ["destructiveForeground", "destructiveFill"],
  ];

  it.each(pairs)("%s on %s meets WCAG AA (4.5:1)", (text, surface) => {
    expect(contrastRatio(palette[text], palette[surface])).toBeGreaterThanOrEqual(4.5);
  });
});

describe.each([webDarkTokens, webLightTokens])("Atlas state colours", (p) => {
  it("keeps progress neutral and status labels legible against their own tints", () => {
    expect(p.statusWorking).toBe(p.mutedForeground);
    for (const [ink, bg] of [
      [p.success, p.successBg],
      [p.destructive, p.dangerBg],
      [p.warning, p.warningBg],
      [p.composerMuted, p.composer],
      [p.composerForeground, p.composer],
    ] as const) {
      expect(contrastRatio(ink, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("keeps input boundaries and focus visible across raised surfaces", () => {
    for (const bg of [
      p.background,
      p.card,
      p.muted,
      p.approvalBg,
      p.popover,
      p.dialog,
      p.sidebar,
    ]) {
      for (const boundary of [p.input, p.ring])
        expect(contrastRatio(boundary, bg)).toBeGreaterThanOrEqual(3);
    }
  });
});
it("validates action and citation contrast across appearances before accepting an accent", () => {
  expect(validateAccent(webLightTokens.accentSeed)).toBe(true);
  expect(validateAccent("#eeeeee")).toBe(false);
});
