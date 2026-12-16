CREATE TABLE "SuperBotCorrection" (
  "id" TEXT PRIMARY KEY,
  "channel" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "original" TEXT NOT NULL,
  "imageHash" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "activeKey" TEXT,
  "rule" TEXT,
  "preview" TEXT,
  "productId" TEXT,
  "productCode" TEXT,
  "reviewedBy" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("status" IN ('PENDING', 'ACCEPTED', 'REJECTED', 'REVOKED')),
  CHECK (("status" = 'ACCEPTED') = ("activeKey" IS NOT NULL))
);

CREATE UNIQUE INDEX "SuperBotCorrection_activeKey_key" ON "SuperBotCorrection"("activeKey");
CREATE INDEX "SuperBotCorrection_status_createdAt_idx" ON "SuperBotCorrection"("status", "createdAt" DESC);
CREATE INDEX "SuperBotCorrection_channel_conversationId_idx" ON "SuperBotCorrection"("channel", "conversationId");
