ALTER TABLE "routines" ADD COLUMN "taskKey" TEXT;
CREATE UNIQUE INDEX "routines_userId_botId_taskKey_key" ON "routines"("userId", "botId", "taskKey");
