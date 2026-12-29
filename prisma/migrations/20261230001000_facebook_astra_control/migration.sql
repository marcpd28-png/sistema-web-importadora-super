CREATE TABLE "FacebookAstraControl" (
    "id" INTEGER PRIMARY KEY,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "enabledAt" TIMESTAMP(3),
    "pageId" TEXT,
    "actorId" TEXT,
    "heartbeat" TIMESTAMP(3),
    "lastError" BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE "FacebookAstraDecision" (
    "key" TEXT PRIMARY KEY,
    "source" TEXT UNIQUE,
    "threadId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "outcome" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "FacebookAstraDecision_createdAt_idx" ON "FacebookAstraDecision"("createdAt");
CREATE INDEX "FacebookAstraDecision_threadId_outcome_idx" ON "FacebookAstraDecision"("threadId", "outcome");
