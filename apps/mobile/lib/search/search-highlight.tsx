import type { StyleProp, TextStyle } from "react-native";
import { Text } from "react-native";

export type MatchPart = { text: string; match: boolean; start: number };

/** Shorter words would light up half of every line. */
const MIN_TERM_LENGTH = 2;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The text split where the query's words appear in it, ignoring case. The server may match more
 * loosely than this (stems, accents), so a row it found can show no highlight at all.
 */
export function searchMatchParts(text: string, query: string): MatchPart[] {
  const terms = [...new Set(query.trim().split(/\s+/u))]
    .filter((term) => term.length >= MIN_TERM_LENGTH)
    // The longer word wins where one contains another.
    .sort((a, b) => b.length - a.length);
  if (!text || terms.length === 0) return text ? [{ text, match: false, start: 0 }] : [];
  const pattern = new RegExp(terms.map(escapeRegExp).join("|"), "giu");
  const parts: MatchPart[] = [];
  let end = 0;
  for (const found of text.matchAll(pattern)) {
    const start = found.index;
    if (start > end) parts.push({ text: text.slice(end, start), match: false, start: end });
    parts.push({ text: found[0], match: true, start });
    end = start + found[0].length;
  }
  if (end < text.length) parts.push({ text: text.slice(end), match: false, start: end });
  return parts;
}

/** One line of text with the query's words drawn in `highlightStyle`. */
export function HighlightedText({
  text,
  query,
  numberOfLines,
  style,
  highlightStyle,
}: {
  text: string;
  query: string;
  numberOfLines?: number;
  style?: StyleProp<TextStyle>;
  highlightStyle: StyleProp<TextStyle>;
}) {
  return (
    <Text numberOfLines={numberOfLines} style={style}>
      {searchMatchParts(text, query).map((part) =>
        part.match ? (
          <Text key={part.start} style={highlightStyle}>
            {part.text}
          </Text>
        ) : (
          part.text
        ),
      )}
    </Text>
  );
}
