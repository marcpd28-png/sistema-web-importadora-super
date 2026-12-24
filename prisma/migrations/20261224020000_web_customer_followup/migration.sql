ALTER TABLE "ChatContact" ADD COLUMN "location" VARCHAR(100);

CREATE TABLE "WebCallAttempt" (
  "id" UUID NOT NULL,
  "conversationId" TEXT NOT NULL,
  "video" BOOLEAN NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL,
  "missedAfter" TIMESTAMP(3) NOT NULL,
  "answeredAt" TIMESTAMP(3),
  "endedAt" TIMESTAMP(3),
  CONSTRAINT "WebCallAttempt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WebCallAttempt_conversationId_fkey" FOREIGN KEY ("conversationId")
    REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "WebCallAttempt_answeredAt_startedAt_idx" ON "WebCallAttempt"("answeredAt", "startedAt" DESC);
CREATE INDEX "WebCallAttempt_conversationId_idx" ON "WebCallAttempt"("conversationId");
