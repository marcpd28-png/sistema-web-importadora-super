CREATE TABLE "PaymentCard" (
    "version" VARCHAR(64) PRIMARY KEY,
    "name" VARCHAR(60) NOT NULL,
    "filename" VARCHAR(180) NOT NULL,
    "jpeg" BYTEA NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3)
);

CREATE UNIQUE INDEX "PaymentCard_active_name" ON "PaymentCard" (lower("name")) WHERE "archivedAt" IS NULL;
