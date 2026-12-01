/** Collapses runs of whitespace and trims, so two spellings of one name compare equal. */
export function normalizeSpecialistName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

/** The key two names are equal by: normalized, case-insensitive. */
export function specialistNameKey(name: string): string {
  return normalizeSpecialistName(name).toLowerCase();
}

/** A pair of profiles at or above this overlap are close enough that creating another needs a reason. */
export const SIMILAR_SPECIALIST_THRESHOLD = 0.34;

const STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "your",
  "you",
  "are",
  "any",
  "use",
  "when",
  "agent",
  "specialist",
  "helper",
]);

type Describable = { name: string; description: string };

function words(text: string): string[] {
  const found = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return found.filter((word) => word.length >= 3 && !STOPWORDS.has(word));
}

/** Name words count twice as much as description words. */
function weightedWords(entry: Describable): Map<string, number> {
  const weights = new Map<string, number>();
  for (const word of words(entry.name)) weights.set(word, 2);
  for (const word of words(entry.description)) weights.set(word, weights.get(word) ?? 1);
  return weights;
}

function byScoreThenName<T extends Describable>(
  a: { entry: T; score: number },
  b: { entry: T; score: number },
): number {
  if (a.score !== b.score) return b.score - a.score;
  const keyA = specialistNameKey(a.entry.name);
  const keyB = specialistNameKey(b.entry.name);
  return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
}

/**
 * Profiles that already cover what a new one would, best first: the weighted overlap of their
 * name and description words with the candidate's. Deterministic, with no model involved.
 */
export function rankSimilarSpecialists<T extends Describable>(
  candidate: Describable,
  existing: readonly T[],
  limit = 5,
): Array<{ profile: T; score: number }> {
  const wanted = weightedWords(candidate);
  return existing
    .map((entry) => {
      const have = weightedWords(entry);
      let shared = 0;
      let total = 0;
      for (const [word, weight] of wanted) {
        const other = have.get(word);
        if (other === undefined) total += weight;
        else {
          shared += Math.min(weight, other);
          total += Math.max(weight, other);
        }
      }
      for (const [word, weight] of have) if (!wanted.has(word)) total += weight;
      return { entry, score: total === 0 ? 0 : shared / total };
    })
    .filter(({ score }) => score >= SIMILAR_SPECIALIST_THRESHOLD)
    .sort(byScoreThenName)
    .slice(0, limit)
    .map(({ entry, score }) => ({ profile: entry, score }));
}

/**
 * Profiles that match a search, best first: the share of the query's words found in the profile's
 * name and description, name words counting double. Any shared word qualifies.
 */
export function rankSpecialistsForQuery<T extends Describable>(
  query: string,
  existing: readonly T[],
  limit = 8,
): Array<{ profile: T; score: number }> {
  const wanted = new Set(words(query));
  if (wanted.size === 0) return [];
  return existing
    .map((entry) => {
      const have = weightedWords(entry);
      let hit = 0;
      let possible = 0;
      for (const word of wanted) {
        possible += 2;
        const weight = have.get(word);
        if (weight !== undefined) hit += weight;
      }
      return { entry, score: hit / possible };
    })
    .filter(({ score }) => score > 0)
    .sort(byScoreThenName)
    .slice(0, limit)
    .map(({ entry, score }) => ({ profile: entry, score }));
}
