-- CreateTable
CREATE TABLE "specialist_profiles" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "instructions" TEXT NOT NULL,
    "skills" JSONB NOT NULL DEFAULT '[]',
    "toolScope" JSONB,
    "modelProvider" TEXT,
    "modelId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "source" TEXT NOT NULL DEFAULT 'chief',
    "useCount" INTEGER NOT NULL DEFAULT 0,
    "lastUsedAt" TIMESTAMP(3),
    "retiredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "specialist_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "specialist_profiles_spaceId_retiredAt_lastUsedAt_idx" ON "specialist_profiles"("spaceId", "retiredAt", "lastUsedAt");

-- Active names are unique per Space, ignoring case; a retired profile frees its name.
CREATE UNIQUE INDEX "specialist_profiles_spaceId_name_lower_key" ON "specialist_profiles"("spaceId", (lower("name"))) WHERE "retiredAt" IS NULL;

-- AddForeignKey
ALTER TABLE "specialist_profiles" ADD CONSTRAINT "specialist_profiles_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "specialist_profiles" ENABLE ROW LEVEL SECURITY;
CREATE POLICY specialist_profiles_tenant ON "specialist_profiles"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY specialist_profiles_system ON "specialist_profiles" USING ((SELECT app_rls_bypass()));

-- Runs keep the profile they started from. Plain nullable columns: the previous release ignores them.
ALTER TABLE "runs" ADD COLUMN "specialistProfileId" TEXT,
ADD COLUMN "specialistProfileVersion" INTEGER,
ADD COLUMN "specialistToolScope" JSONB;

