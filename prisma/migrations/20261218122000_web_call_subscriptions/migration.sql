CREATE TABLE "WebCallSubscription" (
  "endpointHash" VARCHAR(64) NOT NULL PRIMARY KEY,
  "conversationId" VARCHAR(68) NOT NULL,
  "binding" UUID NOT NULL,
  "subscription" JSONB NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL
);

CREATE INDEX "WebCallSubscription_conversationId_expiresAt_idx" ON "WebCallSubscription"("conversationId", "expiresAt");
CREATE INDEX "WebCallSubscription_expiresAt_idx" ON "WebCallSubscription"("expiresAt");
