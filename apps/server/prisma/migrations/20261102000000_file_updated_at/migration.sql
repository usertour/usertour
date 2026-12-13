-- New tables carry updatedAt; File was created without it. Existing rows take
-- the time they last changed: completion, or creation if never completed.
ALTER TABLE "File" ADD COLUMN "updatedAt" TIMESTAMPTZ(6);

UPDATE "File" SET "updatedAt" = COALESCE("completedAt", "createdAt");

ALTER TABLE "File" ALTER COLUMN "updatedAt" SET NOT NULL;
