BEGIN;
CREATE TABLE "AstraDeliveryChannel" (
  "channel" TEXT PRIMARY KEY CHECK ("channel" IN ('WEB','MESSENGER')),
  "enabledFrom" TIMESTAMP(3)
);
CREATE TABLE "AstraDispatch" (
  "channel" TEXT NOT NULL CHECK ("channel" IN ('WEB','MESSENGER')),
  "conversationId" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  PRIMARY KEY ("channel","conversationId","messageId")
);
CREATE INDEX "AstraDispatch_createdAt_idx" ON "AstraDispatch"("createdAt");
COMMIT;
