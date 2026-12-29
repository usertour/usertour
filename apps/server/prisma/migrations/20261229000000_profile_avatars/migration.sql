-- Existing files all have a project. New account avatars have only a user (ADR 0024).
ALTER TYPE "FileStatus" ADD VALUE 'DELETING';
ALTER TABLE "File"
  ALTER COLUMN "projectId" DROP NOT NULL,
  ADD COLUMN "userId" TEXT,
  ADD CONSTRAINT "File_one_owner_check" CHECK (num_nonnulls("projectId", "userId") = 1),
  ADD CONSTRAINT "File_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "File_userId_idx" ON "File"("userId");
-- Multiple pending uploads are fine. Only one can be the current avatar.
CREATE UNIQUE INDEX "File_current_avatar_idx" ON "File"("userId")
  WHERE "purpose" = 'PROFILE_AVATAR' AND "status" = 'UPLOADED';
