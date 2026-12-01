import type { SearchHit } from "@rakazo/contracts";
import { dedupeSearchHits, searchHitListKey } from "@rakazo/core";
import { searchKindLabel } from "@rakazo/i18n/search";
import { mobileSearchDestination } from "./search-destination";
import { searchHitRowPreview } from "./search-list";

export type SearchSheetRow = {
  key: string;
  title: string;
  preview: string;
  label: string;
  kind: SearchHit["kind"];
  destination: ReturnType<typeof mobileSearchDestination>;
};

/** What a search finds in the Space: its messages, files, links and routines. */
export function searchSheetRows(query: string, hits: readonly SearchHit[]): SearchSheetRow[] {
  if (!query.trim()) return [];
  return dedupeSearchHits(hits)
    .filter((hit) => hit.kind !== "conversation")
    .map((hit) => ({
      key: searchHitListKey(hit),
      title: hit.title,
      preview: searchHitRowPreview(hit),
      label: searchKindLabel(hit),
      kind: hit.kind,
      destination: mobileSearchDestination(hit),
    }));
}
