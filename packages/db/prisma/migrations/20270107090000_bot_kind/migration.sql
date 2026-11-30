ALTER TABLE "bots" ADD COLUMN "kind" TEXT;

CREATE UNIQUE INDEX "bots_chief_space_key" ON "bots"("spaceId") WHERE "kind" = 'chief';
