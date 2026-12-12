-- Sole statement so the lineage index can build without blocking run writes.
CREATE INDEX CONCURRENTLY "runs_delegatedFromRunId_idx" ON "runs"("delegatedFromRunId");
