-- Legacy file backfill is now a manual one-off CLI command instead of a
-- startup job, so InstanceSetting no longer tracks backfill state (ADR 0024).
ALTER TABLE "InstanceSetting" DROP COLUMN IF EXISTS "legacyFilesBackfilledAt";
ALTER TABLE "InstanceSetting" DROP COLUMN IF EXISTS "legacyFilesBackfilledScope";
