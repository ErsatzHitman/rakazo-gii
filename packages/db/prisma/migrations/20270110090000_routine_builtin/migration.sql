ALTER TABLE "routines" ADD COLUMN "builtin" TEXT;
CREATE UNIQUE INDEX "routines_userId_botId_builtin_key" ON "routines"("userId", "botId", "builtin");
