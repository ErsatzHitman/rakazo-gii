import { bestEffort } from "@rakazo/logging/best-effort";
import type { ReactElement } from "react";
import { useEffect, useMemo, useState } from "react";

type PrismModule = typeof import("prism-react-renderer");

export const MAX_HIGHLIGHTED_CHARACTERS = 20_000;
export const MAX_HIGHLIGHTED_LINES = 500;

// Prism lists plain text next to real languages. A text fence reads as prose and stays unstyled.
const UNHIGHLIGHTED = new Set(["plain", "plaintext", "text", "txt"]);

// Tokens carry class names only. The page colours them from its own tokens.
const classOnlyTheme = { plain: {}, styles: [] };

let loaded: PrismModule | undefined;
let loading: Promise<PrismModule | undefined> | undefined;

// The highlighter loads the first time a block names a language, never with the chat.
function loadPrism() {
  loading ??= bestEffort("load chat code highlighter", import("prism-react-renderer")).then(
    (module) => {
      if (module) loaded = module;
      else loading = undefined;
      return loaded;
    },
  );
  return loading;
}

function highlightable(prism: PrismModule, code: string, language: string) {
  return (
    !UNHIGHLIGHTED.has(language) &&
    Object.hasOwn(prism.Prism.languages, language) &&
    typeof prism.Prism.languages[language] === "object" &&
    code.length <= MAX_HIGHLIGHTED_CHARACTERS &&
    code.split("\n").length <= MAX_HIGHLIGHTED_LINES
  );
}

/**
 * A finished fence's code with a span around each token, or undefined while the highlighter
 * loads or when the block stays plain: no language, one Prism does not know, or too long.
 * The text content is the code unchanged, so copying still returns exactly what was written.
 */
export function useHighlightedCode(
  block: { code: string; language: string } | undefined,
): ReactElement | undefined {
  const [prism, setPrism] = useState(loaded);
  const wanted = block !== undefined && block.language !== "";
  useEffect(() => {
    if (!wanted || prism) return;
    let current = true;
    void loadPrism().then((next) => {
      if (current && next) setPrism(next);
    });
    return () => {
      current = false;
    };
  }, [wanted, prism]);

  const code = block?.code ?? "";
  const language = (block?.language ?? "").toLowerCase();
  return useMemo(() => {
    if (!wanted || !prism || !highlightable(prism, code, language)) return undefined;
    const { Highlight, Prism } = prism;
    return (
      <Highlight prism={Prism} theme={classOnlyTheme} code={code} language={language}>
        {({ tokens, getTokenProps }) => (
          <code className={`language-${language}`}>
            {tokens.map((line, lineIndex) => (
              <span key={lineIndex}>
                {line.map((token, tokenIndex) => {
                  // An empty line carries a newline for display; the text already has its own.
                  return (
                    <span key={tokenIndex} className={getTokenProps({ token }).className}>
                      {token.empty ? "" : token.content}
                    </span>
                  );
                })}
                {lineIndex < tokens.length - 1 ? "\n" : null}
              </span>
            ))}
          </code>
        )}
      </Highlight>
    );
  }, [wanted, prism, code, language]);
}
