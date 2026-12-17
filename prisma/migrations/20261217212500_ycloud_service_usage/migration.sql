CREATE TABLE "WhatsAppDelivery" (
    "id" TEXT NOT NULL,
    "sender" VARCHAR(20) NOT NULL,
    "deliveredAt" TIMESTAMP(3) NOT NULL,
    "pricing" VARCHAR(16) NOT NULL,
    CONSTRAINT "WhatsAppDelivery_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WhatsAppDelivery_sender_deliveredAt_idx" ON "WhatsAppDelivery"("sender", "deliveredAt");
