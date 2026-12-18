ALTER TABLE "AstraDraft"
    ADD COLUMN "policyRevision" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "evidence" JSONB;

CREATE TABLE "AstraPolicy" (
    "channel" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "config" JSONB NOT NULL,
    "authorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AstraPolicy_pkey" PRIMARY KEY ("channel", "revision")
);
