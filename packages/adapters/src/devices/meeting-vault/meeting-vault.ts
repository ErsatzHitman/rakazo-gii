import path from "node:path";
import type { MeetingTurn } from "@rakazo/contracts";
import { deadlineSignal, snippetAroundMatch, withAbort } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import type { MeetingIndex } from "../../meeting-search/local-index.js";
import { createMeetingIndex } from "../../meeting-search/local-index.js";
import type {
  MeetingVaultRequest,
  MeetingVaultResult,
} from "../../meetings/meeting-vault-protocol.js";
import {
  checkIndexTree,
  deleteMeeting,
  meetingKey,
  openScope,
  readMeeting,
  saveMeeting,
  scopeKey,
} from "./meeting-files.js";

type Search = Extract<MeetingVaultRequest["operation"], { kind: "search" }>;
type Hit = MeetingTurn & { meetingId: string };

// One desktop owns a vault. Keep the folder swap and recovery serialized with
// reads of this scope, without blocking other users, Spaces or assistants.
const pending = new Map<string, Promise<MeetingVaultResult>>();

export async function handleMeetingVault(
  root: string,
  request: MeetingVaultRequest,
  signal: AbortSignal,
): Promise<MeetingVaultResult> {
  signal.throwIfAborted();
  const key = scopeKey(request);
  const directory = path.resolve(root, key);
  const previous = pending.get(directory);
  const run = () => execute(root, key, request.operation, signal);
  const current = previous ? previous.then(run, run) : run();
  pending.set(directory, current);
  try {
    return await current;
  } finally {
    if (pending.get(directory) === current) pending.delete(directory);
  }
}

async function execute(
  root: string,
  key: string,
  operation: MeetingVaultRequest["operation"],
  signal: AbortSignal,
): Promise<MeetingVaultResult> {
  signal.throwIfAborted();
  const scope = await openScope(root, key, operation.kind === "save");
  if (!scope)
    return operation.kind === "search" ? { kind: "results", hits: [] } : { kind: "missing" };
  switch (operation.kind) {
    case "read": {
      const turns = await readMeeting(scope, operation.meetingId, signal);
      return turns ? { kind: "transcript", turns } : { kind: "missing" };
    }
    case "search":
      return { kind: "results", hits: await search(scope, operation, signal) };
    case "save":
      await saveMeeting(scope, operation, signal);
      break;
    case "delete":
      if (!(await deleteMeeting(scope, operation.meetingId, signal))) return { kind: "missing" };
      break;
  }
  await optionalIndex(scope, signal, async (index, deadline) => {
    await checkIndexTree(scope);
    deadline.throwIfAborted();
    await index.refresh(deadline);
  });
  return { kind: operation.kind === "save" ? "saved" : "deleted" };
}

async function optionalIndex<T>(
  scope: string,
  signal: AbortSignal,
  work: (index: MeetingIndex, deadline: AbortSignal) => Promise<T>,
) {
  const index = createMeetingIndex(scope);
  const deadline = deadlineSignal(index.semanticSearch ? 12_000 : 5_000, signal);
  const run = async () => work(index, deadline);
  const result = await bestEffort("local meeting index", withAbort(run(), deadline));
  signal.throwIfAborted();
  return result;
}

async function search(scope: string, operation: Search, signal: AbortSignal) {
  const query = operation.query.trim().toLowerCase();
  const terms = [...new Set(query.match(/[\p{L}\p{M}\p{N}]+/gu))].slice(0, 24);
  const limit = Math.min(operation.limit, 20);
  if (!terms.length || !operation.meetingIds.length || limit < 1) return [];
  const candidates = Math.max(20, limit * 3);
  const matches = await optionalIndex(scope, signal, async (index, deadline) => {
    const paths = await index.search(operation.query, candidates, deadline);
    const semantic =
      index.semanticSearch &&
      (await bestEffort(
        "local meeting similarity search",
        index.semanticSearch(operation.query, candidates, deadlineSignal(9_000, deadline)),
      ));
    return { paths, semantic };
  });

  // Index entries are untrusted ranking hints, never paths to open or text to return.
  const allowed = new Map(operation.meetingIds.map((id) => [meetingKey(scope, id), id]));
  const ranked = new Set<string>();
  for (const file of matches?.paths ?? []) {
    const match = /^([a-f0-9]{64})[/\\](?:transcript|summary|decisions)\.md$/u.exec(file);
    const id = match && allowed.get(match[1]!);
    if (id) ranked.add(id);
  }
  // A vector hit may share no words with the question. Match its cited turn to the
  // original recording and return only the original speech, never index-generated text.
  const similar = new Map<string, Set<number>>();
  for (const { file, snippet } of matches?.semantic ?? []) {
    const match = /^([a-f0-9]{64})[/\\]transcript\.md$/u.exec(file);
    const id = match && allowed.get(match[1]!);
    if (!id) continue;
    const seconds = similar.get(id) ?? new Set<number>();
    for (const timestamp of snippet.matchAll(/- \[(\d{1,5}):([0-5]\d)\] \*\*/gu)) {
      seconds.add(Number(timestamp[1]) * 60 + Number(timestamp[2]));
    }
    if (seconds.size) {
      ranked.add(id);
      similar.set(id, seconds);
    }
  }

  // A partial index must not hide a better match. Scan the remaining authorized
  // sources only until every slot is filled with an exact phrase.
  const best: { score: number; hit: Hit }[] = [];
  const exactScore = terms.length + 1;
  for (const id of allowed.values()) ranked.add(id);
  meetings: for (const meetingId of ranked) {
    const turns = await readMeeting(scope, meetingId, signal);
    for (const turn of turns ?? []) {
      const text = turn.text.toLowerCase();
      const speaker = turn.speaker.toLowerCase();
      let anchor = text.includes(query) ? query : "";
      let score = anchor || speaker.includes(query) ? exactScore : 0;
      if (!score) {
        for (const term of terms) {
          if (text.includes(term)) anchor ||= term;
          else if (!speaker.includes(term)) continue;
          score++;
        }
      }
      if (similar.get(meetingId)?.has(Math.floor(turn.startMs / 1000)) && score < exactScore)
        score += 0.75;
      if (!score || (best.length === limit && score <= best[limit - 1]!.score)) continue;
      const hit = { ...turn, meetingId, text: snippetAroundMatch(turn.text, anchor, 600) };
      best.push({ score, hit });
      best.sort((a, b) => b.score - a.score);
      if (best.length > limit) best.pop();
      if (best[limit - 1]?.score === exactScore) break meetings;
    }
  }
  signal.throwIfAborted();
  return best.map(({ hit }) => hit);
}
