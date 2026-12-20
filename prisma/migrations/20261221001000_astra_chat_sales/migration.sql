-- AlterTable
ALTER TABLE "AstraSale" ADD COLUMN     "channel" TEXT NOT NULL DEFAULT 'WEB';

-- CreateTable
CREATE TABLE "AstraCheckout" (
    "id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "outgoingId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AstraCheckout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AstraProof" (
    "id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "attachmentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "orderId" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AstraProof_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AstraCheckout_channel_conversationId_createdAt_idx" ON "AstraCheckout"("channel", "conversationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AstraCheckout_channel_conversationId_messageId_key" ON "AstraCheckout"("channel", "conversationId", "messageId");

-- CreateIndex
CREATE INDEX "AstraProof_orderId_receivedAt_idx" ON "AstraProof"("orderId", "receivedAt");

-- CreateIndex
CREATE INDEX "AstraProof_channel_conversationId_receivedAt_idx" ON "AstraProof"("channel", "conversationId", "receivedAt");

-- CreateIndex
CREATE INDEX "AstraSale_channel_conversationId_createdAt_idx" ON "AstraSale"("channel", "conversationId", "createdAt");

-- AddForeignKey
ALTER TABLE "AstraProof" ADD CONSTRAINT "AstraProof_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "AstraSale"("orderId") ON DELETE SET NULL ON UPDATE CASCADE;
