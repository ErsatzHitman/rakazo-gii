export const message =
  "Scope this routine read with USER_ROUTINES from @rakazo/db so the assistant's own scheduled tasks stay out of the owner's routines. If the read must see tasks (the code that runs, retries or sweeps routines), add the file to the baseline with a reason.";

export const include = ["{apps,packages}/**/*.{ts,mts}"];

export const exclude = [
  "**/*.{test,spec}.*",
  "packages/db/src/generated/**",
  "packages/testkit/**",
];

const READ = /\.routine\.(?:findMany|findFirst|count|groupBy)\(/g;

/** One hit per routine read whose arguments mention neither USER_ROUTINES nor taskKey. */
export function count(text) {
  const hits = [];
  for (const match of text.matchAll(READ)) {
    let depth = 1;
    let end = match.index + match[0].length;
    for (; end < text.length && depth > 0; end += 1) {
      if (text[end] === "(") depth += 1;
      else if (text[end] === ")") depth -= 1;
    }
    const call = text.slice(match.index, end);
    if (/\bUSER_ROUTINES\b|\btaskKey\b/.test(call)) continue;
    hits.push({
      line: text.slice(0, match.index).split("\n").length,
      text: match[0],
    });
  }
  return hits;
}
