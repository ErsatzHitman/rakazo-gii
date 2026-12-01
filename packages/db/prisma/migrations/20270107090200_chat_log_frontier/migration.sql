-- How many leading messages of the thread's log have a built node, and every node whose messages
-- all lie before that is built too: where a pass looks for work to do. Only the pass holding the
-- thread's lease raises it.
ALTER TABLE "chat_log_views" ADD COLUMN "leavesBuiltThrough" INTEGER NOT NULL DEFAULT 0;
