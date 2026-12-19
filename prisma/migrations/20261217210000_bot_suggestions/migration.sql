CREATE TABLE "BotSuggestion" (
  "id" TEXT PRIMARY KEY,
  "fingerprint" TEXT NOT NULL UNIQUE,
  "advisorId" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "channel" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "question" TEXT NOT NULL,
  "reply" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING', 'DRAFTED', 'REJECTED')),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedAt" TIMESTAMP(3),
  "reviewedBy" TEXT,
  "ruleId" TEXT
);
CREATE INDEX "BotSuggestion_status_createdAt_idx" ON "BotSuggestion" ("status", "createdAt");
