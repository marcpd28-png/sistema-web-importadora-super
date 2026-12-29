BEGIN;

ALTER TABLE "Product" ADD COLUMN "catalogHiddenBy" TEXT;

-- Stock sync, bulk upserts and live ERP price checks all write isVisible.
-- Keep their inventory changes, but only an explicit publication clears the hold.
CREATE FUNCTION keep_catalog_product_hidden() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."isVisible" := false;
  RETURN NEW;
END;
$$;

CREATE TRIGGER keep_catalog_product_hidden
BEFORE UPDATE OF "isVisible", "catalogHiddenBy" ON "Product"
FOR EACH ROW WHEN (NEW."catalogHiddenBy" IS NOT NULL AND NEW."isVisible")
EXECUTE FUNCTION keep_catalog_product_hidden();

COMMIT;
