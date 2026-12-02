-- Projects are soft-deleted by their OWNER: the row stays (so the data can be
-- purged in FK-safe batches later) but every entry point treats it as gone.
-- Existing rows are live, hence nullable columns with no backfill.
ALTER TABLE "Project" ADD COLUMN "deletedAt" TIMESTAMPTZ(6);
ALTER TABLE "Project" ADD COLUMN "deletedByUserId" TEXT;
ALTER TABLE "Project" ADD COLUMN "purgeAfter" TIMESTAMPTZ(6);

-- The purge job scans for deleted projects whose grace period has passed.
CREATE INDEX "Project_deletedAt_purgeAfter_idx" ON "Project"("deletedAt", "purgeAfter");
