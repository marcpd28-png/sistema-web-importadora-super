BEGIN;
ALTER TABLE "Product"
  ADD COLUMN "catalogHiddenByName" TEXT,
  ADD COLUMN "catalogHiddenAt" TIMESTAMPTZ(3);

-- Older holds have an operator ID but no reliable time. ERP sync changes updatedAt.
UPDATE "Product" p
SET "catalogHiddenByName" = u."name"
FROM "User" u
WHERE p."catalogHiddenBy" = u.id AND NOT p."isVisible";
COMMIT;
