ALTER TABLE "AstraUsage"
  ADD COLUMN "turnKey" TEXT,
  ADD COLUMN "httpStatus" INTEGER,
  ADD COLUMN "durationMs" INTEGER;
CREATE INDEX "AstraUsage_turnKey_idx" ON "AstraUsage" ("turnKey");
CREATE INDEX "AstraUsage_channel_conversationId_createdAt_idx"
  ON "AstraUsage" ("channel","conversationId","createdAt");
