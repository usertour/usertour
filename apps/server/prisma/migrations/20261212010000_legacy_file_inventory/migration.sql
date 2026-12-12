-- No bucket access or data backfill during deployment.
ALTER TABLE "File"
    ADD COLUMN "legacyStorageId" TEXT,
    ADD COLUMN "legacyETag" TEXT,
    ADD CONSTRAINT "File_legacy_metadata_pair" CHECK (
        ("legacyStorageId" IS NULL) = ("legacyETag" IS NULL)
    );

-- Independent of Project and File cascades. A shared key must not look
-- unclaimed once one of its owners has been purged.
CREATE TABLE "LegacyFileHold" (
    "path" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LegacyFileHold_pkey" PRIMARY KEY ("path")
);
