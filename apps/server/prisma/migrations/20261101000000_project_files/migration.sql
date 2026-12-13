-- Managed file storage (ADR 0024): every uploaded file gets a row owned by its
-- project, so deleting the project can delete its files. Existing uploads are
-- registered later by the legacy backfill job (legacy = true, no purpose).

-- CreateEnum
CREATE TYPE "FileStatus" AS ENUM ('PENDING', 'PROCESSING', 'UPLOADED');

-- CreateEnum
CREATE TYPE "FilePurpose" AS ENUM ('PROJECT_LOGO', 'CONTENT_ICON', 'CONTENT_IMAGE', 'THEME_IMAGE', 'THEME_AVATAR');

-- Set once the legacy backfill has registered every pre-existing upload URL;
-- project purges wait for it (STORAGE_LEGACY_BACKFILL auto / report).
ALTER TABLE "InstanceSetting" ADD COLUMN "legacyFilesBackfilledAt" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "File" (
    "id" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "projectId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "purpose" "FilePurpose",
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "status" "FileStatus" NOT NULL DEFAULT 'PENDING',
    "createdByUserId" TEXT,
    "legacy" BOOLEAN NOT NULL DEFAULT false,
    "completedAt" TIMESTAMPTZ(6),

    CONSTRAINT "File_pkey" PRIMARY KEY ("id")
);

-- A legacy object may be shared by several projects: it is deleted only with
-- the last row that has its key.
CREATE INDEX "File_key_idx" ON "File"("key");

-- Cleanup sweep of abandoned PENDING / PROCESSING uploads.
CREATE INDEX "File_status_createdAt_idx" ON "File"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "File_projectId_key_key" ON "File"("projectId", "key");

-- RESTRICT: the project purge deletes a project's files (objects, then rows)
-- before the project row.
ALTER TABLE "File" ADD CONSTRAINT "File_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Every upload declares what it is for; only legacy rows have no purpose.
ALTER TABLE "File" ADD CONSTRAINT "File_purpose_check"
  CHECK ("purpose" IS NOT NULL OR "legacy");
