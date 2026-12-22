CREATE TABLE "AstraQuality" (
  "id" TEXT PRIMARY KEY,
  "channel" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL,
  "dueAt" TIMESTAMP(3),
  "checkedAt" TIMESTAMP(3),
  "category" TEXT,
  "reason" TEXT,
  "outcome" TEXT,
  "reviewedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "AstraQuality_channel_conversationId_messageId_key" ON "AstraQuality"("channel","conversationId","messageId");
CREATE INDEX "AstraQuality_dueAt_idx" ON "AstraQuality"("dueAt");
CREATE INDEX "AstraQuality_receivedAt_idx" ON "AstraQuality"("receivedAt");
