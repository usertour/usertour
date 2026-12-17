-- Store File.purpose as TEXT instead of a Postgres enum so upload purposes can
-- evolve (added, renamed, or retired) in application code without enum DDL
-- migrations. File_purpose_check ("purpose" IS NOT NULL OR "legacy") stays intact.
ALTER TABLE "File" ALTER COLUMN "purpose" TYPE TEXT USING "purpose"::TEXT;
DROP TYPE "FilePurpose";
