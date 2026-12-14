import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import { createQmdIndex } from "../providers/meeting-search/qmd/qmd-index.js";

export interface MeetingIndex {
  refresh(signal: AbortSignal): Promise<void>;
  search(query: string, limit: number, signal: AbortSignal): Promise<string[]>;
  semanticSearch?(
    query: string,
    limit: number,
    signal: AbortSignal,
  ): Promise<{ file: string; snippet: string }[]>;
}

const disabled: MeetingIndex = {
  async refresh() {},
  async search() {
    return [];
  },
};

function localPath(path: string): boolean {
  return process.platform === "win32"
    ? /^[a-z]:[\\/]/i.test(path)
    : isAbsolute(path) && !path.startsWith("//");
}

/** The operator supplies the installed CLI's JS entry point and, optionally, its Node runtime. */
export function createMeetingIndex(directory: string): MeetingIndex {
  const cli = process.env.MEETING_SEARCH_CLI?.trim();
  const node = process.env.MEETING_SEARCH_NODE?.trim() || process.execPath;
  if (!cli || !localPath(cli) || !/\.m?js$/i.test(cli) || !localPath(node)) return disabled;
  if (!existsSync(cli) || !existsSync(node)) return disabled;
  if (!localPath(directory)) throw new Error("Meeting archive must be an absolute local path");
  const model = process.env.MEETING_SEARCH_EMBED_MODEL?.trim();
  return createQmdIndex(directory, node, cli, model && localPath(model) ? model : undefined);
}
