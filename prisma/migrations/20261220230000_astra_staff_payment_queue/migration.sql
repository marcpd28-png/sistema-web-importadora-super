ALTER TABLE "AstraSale" ADD COLUMN "paymentReportedAt" TIMESTAMP(3),
    ADD COLUMN "reportedMethod" VARCHAR(30);

CREATE INDEX "AstraSale_paymentReportedAt_idx" ON "AstraSale"("paymentReportedAt");
