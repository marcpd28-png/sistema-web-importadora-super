CREATE TABLE "AstraUsage" (
  "id" TEXT PRIMARY KEY,
  "channel" TEXT NOT NULL,
  "conversationId" TEXT,
  "operation" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "inputTokens" INTEGER NOT NULL,
  "cachedTokens" INTEGER NOT NULL,
  "outputTokens" INTEGER NOT NULL,
  "searches" INTEGER NOT NULL,
  "nanoUsd" BIGINT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "AstraUsage_createdAt_channel_conversationId_idx"
ON "AstraUsage" ("createdAt", "channel", "conversationId");
