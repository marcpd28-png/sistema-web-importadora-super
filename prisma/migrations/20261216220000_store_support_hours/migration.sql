ALTER TABLE "StoreSettings" ALTER COLUMN "supportHours"
  SET DEFAULT 'De lunes a sábado de 8:00 a. m. a 7:00 p. m. y los domingos de 8:00 a. m. a 8:00 p. m.';

-- Preserve any schedule edited by an administrator.
UPDATE "StoreSettings" SET "supportHours" = DEFAULT, "updatedAt" = CURRENT_TIMESTAMP
WHERE id = 1 AND "businessName" = 'Importaciones Super' AND "supportHours" = 'Lun a sáb 8:00 am - 7:00 pm';
