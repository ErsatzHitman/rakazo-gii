CREATE TABLE "chat_log_entries" (
  "id" TEXT PRIMARY KEY,
  "threadId" TEXT NOT NULL REFERENCES "threads"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "spaceId" TEXT NOT NULL,
  "index" INTEGER NOT NULL,
  "messageId" TEXT NOT NULL REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "chat_log_entries_threadId_index_key" ON "chat_log_entries"("threadId", "index");
CREATE UNIQUE INDEX "chat_log_entries_messageId_key" ON "chat_log_entries"("messageId");

CREATE TABLE "chat_log_nodes" (
  "id" TEXT PRIMARY KEY,
  "threadId" TEXT NOT NULL REFERENCES "threads"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "spaceId" TEXT NOT NULL,
  "level" INTEGER NOT NULL,
  "index" INTEGER NOT NULL,
  "content" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "lengthTries" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "chat_log_nodes_threadId_level_index_key" ON "chat_log_nodes"("threadId", "level", "index");

CREATE TABLE "chat_log_views" (
  "threadId" TEXT PRIMARY KEY REFERENCES "threads"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "spaceId" TEXT NOT NULL,
  "leafCount" INTEGER NOT NULL DEFAULT 0,
  "lines" JSONB NOT NULL DEFAULT '[]',
  "shrinking" BOOLEAN NOT NULL DEFAULT false,
  "compactionLines" JSONB NOT NULL DEFAULT '[]',
  "compactionShrinking" BOOLEAN NOT NULL DEFAULT false,
  "viewBytes" INTEGER NOT NULL DEFAULT 0,
  "version" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE "chat_log_entries" ENABLE ROW LEVEL SECURITY;
CREATE POLICY chat_log_entries_tenant ON "chat_log_entries"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY chat_log_entries_system ON "chat_log_entries" USING ((SELECT app_rls_bypass()));

ALTER TABLE "chat_log_nodes" ENABLE ROW LEVEL SECURITY;
CREATE POLICY chat_log_nodes_tenant ON "chat_log_nodes"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY chat_log_nodes_system ON "chat_log_nodes" USING ((SELECT app_rls_bypass()));

ALTER TABLE "chat_log_views" ENABLE ROW LEVEL SECURITY;
CREATE POLICY chat_log_views_tenant ON "chat_log_views"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY chat_log_views_system ON "chat_log_views" USING ((SELECT app_rls_bypass()));
