-- CreateTable
CREATE TABLE "AstraHandoff" (
    "id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "orderId" TEXT,
    "kind" TEXT NOT NULL,
    "advisorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "quotedBy" TEXT,
    "shippingCents" INTEGER,

    CONSTRAINT "AstraHandoff_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AstraHandoff_orderId_key" ON "AstraHandoff"("orderId");

-- CreateIndex
CREATE INDEX "AstraHandoff_channel_conversationId_closedAt_idx" ON "AstraHandoff"("channel", "conversationId", "closedAt");

-- CreateIndex
CREATE INDEX "AstraHandoff_closedAt_createdAt_idx" ON "AstraHandoff"("closedAt", "createdAt");

-- AddForeignKey
ALTER TABLE "AstraHandoff" ADD CONSTRAINT "AstraHandoff_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "AstraSale"("orderId") ON DELETE CASCADE ON UPDATE CASCADE;
