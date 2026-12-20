-- CreateTable
CREATE TABLE "AstraSale" (
    "orderId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "referralId" TEXT,
    "shippingCents" INTEGER NOT NULL,
    "webOffer" BOOLEAN NOT NULL,
    "hadAgent" BOOLEAN NOT NULL,
    "attribution" TEXT,
    "paymentSource" TEXT,
    "settlementKey" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AstraSale_pkey" PRIMARY KEY ("orderId")
);

-- CreateTable
CREATE TABLE "AstraReferral" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "outboundId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AstraReferral_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AstraSale_receiptId_key" ON "AstraSale"("receiptId");

-- CreateIndex
CREATE UNIQUE INDEX "AstraSale_referralId_key" ON "AstraSale"("referralId");

-- CreateIndex
CREATE UNIQUE INDEX "AstraSale_settlementKey_key" ON "AstraSale"("settlementKey");

-- CreateIndex
CREATE INDEX "AstraSale_conversationId_createdAt_idx" ON "AstraSale"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "AstraSale_confirmedAt_attribution_idx" ON "AstraSale"("confirmedAt", "attribution");

-- CreateIndex
CREATE INDEX "AstraReferral_createdAt_idx" ON "AstraReferral"("createdAt");

-- AddForeignKey
ALTER TABLE "AstraSale" ADD CONSTRAINT "AstraSale_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AstraSale" ADD CONSTRAINT "AstraSale_referralId_fkey" FOREIGN KEY ("referralId") REFERENCES "AstraReferral"("id") ON DELETE SET NULL ON UPDATE CASCADE;
