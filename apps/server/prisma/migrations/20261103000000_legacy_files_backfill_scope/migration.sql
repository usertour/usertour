-- Records the S3 bucket and legacy public URL bases covered by the completed
-- legacy-file backfill, so switching from local to S3 or adding a legacy domain
-- re-runs the backfill and pauses project purges until it finishes (ADR 0024).
ALTER TABLE "InstanceSetting" ADD COLUMN "legacyFilesBackfilledScope" TEXT;
