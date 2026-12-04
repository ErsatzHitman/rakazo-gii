import { OFFICE_NOTES_SCOPE } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import type { NoteKind } from "./office-notes.js";
import { NOTE_DIRECTORY, noteSummaryLine, parseNote } from "./office-notes.js";

/** Most documents one run's notes are read from. */
const MAX_DOCUMENTS = 100;
/** The notes turn is cut to this many characters before it joins the shared transcript cap. */
export const MAX_NOTE_LINES_CHARS = 4_000;

const KINDS = Object.entries(NOTE_DIRECTORY) as [NoteKind, string][];

/**
 * What this run recorded in the Chief's notes, as one plain line per entry, from stored rows alone
 * so a retried job rebuilds the same turn. An entry a later run overwrote is that run's to send,
 * and one that was forgotten or tidied away yields nothing.
 */
export async function officeNoteLinesForRun(
  prisma: PrismaClient,
  run: { id: string; spaceId: string; botId: string; startedAt: Date | null; createdAt: Date },
): Promise<{ lines: string[]; latest: Date | undefined }> {
  const documents = await prisma.memoryDocument.findMany({
    where: {
      spaceId: run.spaceId,
      scope: OFFICE_NOTES_SCOPE,
      botId: run.botId,
      updatedAt: { gte: run.startedAt ?? run.createdAt },
    },
    orderBy: [{ updatedAt: "desc" }, { path: "asc" }],
    take: MAX_DOCUMENTS,
    select: { id: true, path: true, content: true, revision: true, updatedAt: true },
  });
  const lines: string[] = [];
  let latest: Date | undefined;
  for (const doc of documents) {
    const kind = KINDS.find(([, directory]) => doc.path.startsWith(directory))?.[0];
    const note = kind ? parseNote(doc.content, kind) : undefined;
    if (!note) continue;
    const revision = await prisma.memoryRevision.findUnique({
      where: { documentId_revision: { documentId: doc.id, revision: doc.revision } },
      select: { sourceRunId: true },
    });
    if (revision?.sourceRunId !== run.id) continue;
    lines.push(noteSummaryLine(note));
    if (!latest || doc.updatedAt > latest) latest = doc.updatedAt;
  }
  return { lines, latest };
}
