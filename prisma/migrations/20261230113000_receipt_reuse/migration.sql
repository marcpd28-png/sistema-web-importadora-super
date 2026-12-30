-- Expression indexes also cover operation numbers read before visual verification.
CREATE INDEX IF NOT EXISTS "AstraProof_operation_lookup" ON "AstraProof"
  ((replace(upper("receiptDetails"->>'operation'), '-', '')));
CREATE INDEX IF NOT EXISTS "AstraProof_file_lookup" ON "AstraProof" (("receiptDetails"->>'fileKey'));
CREATE INDEX IF NOT EXISTS "AstraProof_crop_lookup" ON "AstraProof" (("receiptDetails"->>'cropKey'));
