import type { ColorTokens, ResolvedAppearance } from "@rakazo/ui-tokens";
import { fontWeight, typeScale } from "@rakazo/ui-tokens";
import { Platform, StyleSheet } from "react-native";

const BLOCK_GAP = 12;
const BODY_FONT_SIZE = typeScale.body.fontSize;
// "ui-monospace" is iOS's own monospaced system font, SF Mono.
const MONO_FONT = Platform.select({ ios: "ui-monospace", default: "monospace" });
const BULLET_SIZE = 5;
// List markers sit in an 18 pt column, 8 pt before the item text.
export const MARKER_COLUMN = 18;
const TASK_BOX_SIZE = 14;
const MARKER_GAP = 8;
const LINK_TILE_SIZE = 18;
const minorHeading = {
  ...typeScale.secondary,
  fontWeight: fontWeight.semibold,
  marginTop: 0,
  marginBottom: 0,
} as const;

const HEADING_MARGIN_TOP = 8;
const HEADING_MARGIN_BOTTOM = 4;

const codeText = {
  fontFamily: MONO_FONT,
  fontSize: typeScale.caption.fontSize,
  lineHeight: undefined,
};

// Code reads as one soft block on the fill; the copy control sits inside its corner.
export const CODE_PADDING = 12;
const CODE_SCROLL_END = 24;
const codeBox = {
  borderWidth: 0,
  borderRadius: 14,
  borderCurve: "continuous" as const,
};

export function markdownStyles(palette: ColorTokens, colorScheme: ResolvedAppearance = "dark") {
  // Code sits a step deeper than the surface it is on: the canvas in dark, the soft grey in light.
  const codeFill = colorScheme === "dark" ? palette.background : palette.muted;
  return StyleSheet.create({
    body: {
      color: palette.foreground,
      ...typeScale.body,
      width: "100%",
      minWidth: 0,
      flexShrink: 1,
      gap: BLOCK_GAP,
    },
    paragraph: {
      marginTop: 0,
      marginBottom: 0,
      width: "100%",
      flexShrink: 1,
    },
    heading1: {
      color: palette.foreground,
      ...typeScale.title,
      fontSize: 22,
      lineHeight: 28,
      fontWeight: fontWeight.bold,
      marginTop: HEADING_MARGIN_TOP,
      marginBottom: HEADING_MARGIN_BOTTOM,
    },
    heading2: {
      color: palette.foreground,
      ...typeScale.headline,
      marginTop: HEADING_MARGIN_TOP,
      marginBottom: HEADING_MARGIN_BOTTOM,
    },
    heading3: {
      color: palette.foreground,
      ...typeScale.body,
      fontWeight: fontWeight.semibold,
      marginTop: HEADING_MARGIN_TOP,
      marginBottom: HEADING_MARGIN_BOTTOM,
    },
    heading4: minorHeading,
    heading5: minorHeading,
    heading6: minorHeading,
    strong: {
      color: palette.foreground,
      fontWeight: fontWeight.semibold,
    },
    link: {
      color: palette.link,
      textDecorationLine: "underline",
      marginBottom: 0,
    },
    // Inline code is set in the monospaced font alone, without a chip around it.
    code_inline: {
      color: palette.foreground,
      fontFamily: MONO_FONT,
      fontSize: typeScale.caption.fontSize,
      backgroundColor: "transparent",
      borderWidth: 0,
      padding: 0,
      borderRadius: 0,
    },
    // Code blocks keep the monospaced font's own line spacing.
    code_block: {
      color: palette.foreground,
      backgroundColor: codeFill,
      borderColor: palette.border,
      ...codeText,
      ...codeBox,
    },
    // The header and code sit inside the fence; a fill of their own would stack the translucent one.
    fence: {
      backgroundColor: codeFill,
      borderColor: palette.border,
      overflow: "hidden",
      ...codeBox,
    },
    fence_code: {
      backgroundColor: "transparent",
      padding: CODE_PADDING,
    },
    fence_header: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: CODE_PADDING,
      paddingTop: 8,
      paddingBottom: 0,
      backgroundColor: "transparent",
    },
    fence_token: codeText,
    // Prose in a fence reads in the body font, not the monospaced one.
    fence_prose: {
      color: palette.foreground,
      ...typeScale.body,
    },
    fence_language_label: {
      ...typeScale.footnote,
      color: palette.mutedForeground,
    },
    blockquote: {
      backgroundColor: "transparent",
      color: palette.mutedForeground,
      borderLeftColor: palette.input,
      borderLeftWidth: 2,
      paddingLeft: 12,
      gap: BLOCK_GAP,
    },
    bullet_list_icon: {
      color: palette.mutedForeground,
    },
    table: {
      borderColor: palette.input,
      borderWidth: StyleSheet.hairlineWidth,
    },
    tr: {
      borderColor: palette.input,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    th: {
      ...typeScale.caption,
      color: palette.foreground,
      fontWeight: fontWeight.medium,
    },
    td: {
      ...typeScale.caption,
      color: palette.mutedForeground,
    },
    bullet_list: {
      gap: BLOCK_GAP,
    },
    ordered_list: {
      gap: BLOCK_GAP,
    },
    ordered_list_icon: {
      color: palette.mutedForeground,
      fontSize: typeScale.secondary.fontSize,
      fontVariant: ["tabular-nums"],
      marginLeft: 0,
      marginRight: 0,
    },
    hr: {
      backgroundColor: palette.border,
      height: StyleSheet.hairlineWidth,
    },
    image: {
      flex: 1,
    },
    // Custom keys. An image label outside a text node inherits no color, so it carries the body color.
    plain_text: {
      color: palette.foreground,
    },
    // The tap-to-load placeholder for a remote image: a filled, bordered pill that reads as a
    // control on the canvas and on a card in both themes.
    image_placeholder: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "flex-start",
      gap: 6,
      minHeight: 32,
      maxWidth: "100%",
      paddingHorizontal: 12,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.secondary,
    },
    image_placeholder_icon: {
      width: 14,
      height: 11,
      borderWidth: 1.5,
      borderRadius: 2,
      borderColor: palette.mutedForeground,
    },
    image_placeholder_alt: {
      flexShrink: 1,
      color: palette.foreground,
      fontSize: 14,
    },
    image_placeholder_host: {
      flexShrink: 1,
      color: palette.mutedForeground,
      fontSize: 13,
    },
    // A website link reads in the body colour. The icon tile is not underlined; only the label is.
    website_link: {
      color: palette.foreground,
      fontWeight: "500",
      textDecorationLine: "none",
    },
    website_link_label: {
      color: palette.foreground,
      fontWeight: "500",
      textDecorationLine: "underline",
      textDecorationColor: palette.input,
    },
    // A page named in a message keeps the text's colour; only a faint underline marks it.
    page_chip_title: {
      textDecorationLine: "underline",
      textDecorationColor:
        palette.foreground.length === 7 ? `${palette.foreground}4D` : palette.input,
    },
    link_favicon_plate: {
      backgroundColor: palette.faviconPlate,
      padding: 2,
    },
    linked_image: {
      width: "100%",
      maxWidth: "100%",
      alignItems: "flex-start",
      gap: 4,
    },
  });
}

/** The app's own styles for what Markdown draws with React Native views: code, diagrams and images. */
export type FenceStyles = ReturnType<typeof markdownStyles>;

export const layout = StyleSheet.create({
  wrap: {
    width: "100%",
    minWidth: 0,
    flexShrink: 1,
  },
  // The marker ends where the item's text begins, on whichever side the row puts the text.
  numberBefore: {
    alignItems: "flex-end",
    marginRight: MARKER_GAP,
  },
  numberAfter: {
    alignItems: "flex-start",
    marginLeft: MARKER_GAP,
  },
  dotBefore: {
    marginLeft: MARKER_COLUMN - BULLET_SIZE,
    marginRight: MARKER_GAP,
  },
  dotAfter: {
    marginLeft: MARKER_GAP,
    marginRight: MARKER_COLUMN - BULLET_SIZE,
  },
  // Only as tall as the first line, so the dot stays on it when the item wraps. The dot sits
  // beside the invisible character and is centred on its line.
  bulletMarker: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
  },
  bulletDot: {
    width: BULLET_SIZE,
    height: BULLET_SIZE,
    borderRadius: BULLET_SIZE / 2,
  },
  taskBefore: {
    marginLeft: MARKER_COLUMN - TASK_BOX_SIZE,
    marginRight: MARKER_GAP,
  },
  taskAfter: {
    marginLeft: MARKER_GAP,
    marginRight: MARKER_COLUMN - TASK_BOX_SIZE,
  },
  taskBox: {
    width: TASK_BOX_SIZE,
    height: TASK_BOX_SIZE,
    borderRadius: 4,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  taskCheck: { fontSize: 11, lineHeight: 13, fontWeight: "700" },
  // Deliberately no `flex: 1`: an automatic basis gives the item its text's natural width.
  listContent: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  reversedRow: {
    flexDirection: "row-reverse",
  },
  codeLine: {
    flexDirection: "row",
  },
  // Room after the longest line, so a scrolled block does not end against its edge.
  codeScrollEnd: {
    paddingRight: CODE_SCROLL_END,
  },
  codeRow: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  // A prose fence wraps, so its text takes the width the copy control leaves it.
  proseCode: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  codeFrame: {
    overflow: "hidden",
  },
  // React Native mirrors `right` in a right-to-left app, so it is always the far side.
  farSideText: {
    textAlign: "right",
  },
  // A text group sits in a row; filling it lets a short line reach the far side too.
  farSideBlock: {
    textAlign: "right",
    width: "100%",
  },
  // An inline view sits on the baseline; this drops it so it centres on the capitals. The gap
  // before the label is part of the view, since inline views do not keep their margins.
  linkMarker: {
    width: LINK_TILE_SIZE + 4,
    height: LINK_TILE_SIZE,
    transform: [{ translateY: (LINK_TILE_SIZE - BODY_FONT_SIZE * 0.7) / 2 }],
  },
  linkTile: {
    width: LINK_TILE_SIZE,
    height: LINK_TILE_SIZE,
    padding: 1,
    borderRadius: 5,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  linkIcon: {
    width: "100%",
    height: "100%",
  },
});
