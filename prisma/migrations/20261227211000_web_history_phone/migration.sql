CREATE TABLE "WebHistoryBinding" (
    "phoneHash" VARCHAR(64) PRIMARY KEY,
    "conversationId" VARCHAR(68) NOT NULL,
    "logId" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "WebHistoryBinding_conversationId_key" ON "WebHistoryBinding"("conversationId");

CREATE TABLE "WebHistoryCheck" (
    "challengeHash" VARCHAR(64) PRIMARY KEY,
    "browserHash" VARCHAR(64) NOT NULL,
    "phoneHash" VARCHAR(64) NOT NULL,
    "logId" TEXT,
    "confirmed" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "WebHistoryCheck_browserHash_key" ON "WebHistoryCheck"("browserHash");
CREATE INDEX "WebHistoryCheck_expiresAt_idx" ON "WebHistoryCheck"("expiresAt");
